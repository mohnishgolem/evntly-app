-- Draft-first invites (Sai, 7 Dec 2026: "Discover → Create → Invite → Claim → Publish").
--
-- Until now a prepared ("assisted") draft needed the owner's recorded yes
-- BEFORE we drafted it. Sai approved preparing a private draft first and
-- sending the claim link in the first message. Everything else about a
-- prepared draft is unchanged and still enforced by the database:
--   * private: no public route, service role only, a hashed single-use link;
--   * the same duplicate, existing-listing and do-not-contact refusals
--     (this goes THROUGH prepare_assisted_draft, never around it);
--   * ownership: no owner email, so a claim must be verified with a code
--     sent to the business's own channel (or its official-site email) before
--     the listing can be approved (enforce_claim_ownership_on_approval);
--   * owner submits, an admin approves; nothing is public before that.
--
-- New here:
-- 1. prepared_basis ('owner_yes' | 'draft_first_invite') and, for a
--    draft-first invite, contact_basis_url: the public page where the
--    business publishes the contact route we used. Fixed once prepared.
-- 2. prepare_draft_first_invite(): requires a prospect (one ledger: dedupe,
--    do-not-contact, outreach history) and a contact-basis page.
-- 3. decline_draft_first_invite(): "Not for me" on the claim page cancels the
--    invitation at once, wipes the prepared details and puts the business on
--    do-not-contact. (Owner-yes drafts keep today's flow: staff confirm first.)
-- 4. Privacy: an unclaimed draft-first invite is deleted as soon as it is
--    cancelled, or 7 days after it expires (the expired link keeps its
--    one-tap delete and "ask for a new link" for that week), instead of 30
--    days after expiry.
-- (Research previews keep their documented-permission gate: none exist yet,
-- and the pilot prepares invites from vendor_prospects.)
--
-- Rollback: supabase/rollbacks/20261214090000_draft_first_invites.down.sql

-- 1 ---------------------------------------------------------------------------
alter table public.vendor_listing_drafts
  add column if not exists prepared_basis text not null default 'owner_yes',
  add column if not exists contact_basis_url text;

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_prepared_basis_check;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_prepared_basis_check
  check (prepared_basis in ('owner_yes', 'draft_first_invite'));

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_contact_basis_url_check;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_contact_basis_url_check
  check (contact_basis_url is null or (char_length(contact_basis_url) <= 500 and contact_basis_url ~* '^https?://'));

-- A draft-first invite is always a prepared draft, linked to a prospect, with
-- the page its contact basis comes from, and never locked to an owner email
-- (nobody gave us one).
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_draft_first_basis;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_draft_first_basis check (
  prepared_basis = 'owner_yes'
  or (origin = 'assisted' and prospect_id is not null and contact_basis_url is not null and email is null)
);

-- The basis is set once, in the transaction that prepared the draft.
create or replace function public.vendor_listing_drafts_basis_guard()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if (new.prepared_basis is distinct from old.prepared_basis or new.contact_basis_url is distinct from old.contact_basis_url)
     and not (old.created_at = now() and old.claimed_at is null) then
    raise exception 'How a draft was prepared can''t be changed. Revoke it and prepare a new one.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.vendor_listing_drafts_basis_guard() from public, anon, authenticated;
drop trigger if exists trg_vendor_listing_drafts_basis_guard on public.vendor_listing_drafts;
create trigger trg_vendor_listing_drafts_basis_guard
  before update of prepared_basis, contact_basis_url on public.vendor_listing_drafts
  for each row execute function public.vendor_listing_drafts_basis_guard();

-- 2 ---------------------------------------------------------------------------
create or replace function public.prepare_draft_first_invite(
  p_token_hash text, p_data jsonb, p_prospect_id uuid, p_created_by uuid,
  p_basis_note text, p_contact_basis_url text, p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  new_id uuid;
begin
  if p_prospect_id is null then
    raise exception 'Link the draft to its prospect first (Admin → Beta Vendors), so outreach and do-not-contact stay in one place.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.vendor_prospects where id = p_prospect_id) then
    raise exception 'Prospect not found.' using errcode = 'P0001';
  end if;
  if p_contact_basis_url is null or p_contact_basis_url !~* '^https?://' then
    raise exception 'Add the page where the business publishes the contact route you''ll use.' using errcode = 'P0001';
  end if;

  -- Same refusals as every prepared draft: do-not-contact, existing listing,
  -- open duplicate (name, Instagram, prospect). Never an owner email.
  new_id := public.prepare_assisted_draft(
    p_token_hash, p_data, null, null, p_prospect_id, p_created_by,
    left('Draft-first invite, owner not asked yet. ' || coalesce(btrim(p_basis_note), ''), 1000),
    now(), p_expires_at
  );

  update public.vendor_listing_drafts
  set prepared_basis = 'draft_first_invite', contact_basis_url = btrim(p_contact_basis_url)
  where id = new_id;

  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (new_id, p_created_by, 'edited', left('draft-first invite; contact basis ' || btrim(p_contact_basis_url), 500));
  return new_id;
end;
$$;
revoke all on function public.prepare_draft_first_invite(text, jsonb, uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.prepare_draft_first_invite(text, jsonb, uuid, uuid, text, text, timestamptz) to service_role;

-- 3 ---------------------------------------------------------------------------
-- "Not for me" from the claim page of a draft-first invite. We never asked
-- them, so we err on their side: cancel now, wipe the prepared details,
-- do-not-contact. The do-not-contact flag on the prospect (and its Instagram)
-- is what stops the business being drafted again; the row itself is purged.
-- Works on an expired (not cancelled) invite too. Returns true when this call
-- did it.
create or replace function public.decline_draft_first_invite(p_token_hash text, p_reason text)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  d record;
begin
  select id, prospect_id into d from public.vendor_listing_drafts
  where token_hash = p_token_hash and origin = 'assisted' and prepared_basis = 'draft_first_invite'
    and claimed_at is null and revoked_at is null
  for update;
  if not found then return false; end if;

  update public.vendor_listing_drafts set revoked_at = now(), data = '{}'::jsonb, updated_at = now() where id = d.id;
  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (d.id, null, 'removal_requested', left('draft-first invite declined on the claim page: ' || coalesce(p_reason, ''), 500)),
         (d.id, null, 'link_revoked', 'cancelled automatically (draft-first decline); prepared details deleted');

  update public.vendor_prospects
  set do_not_contact = true,
      do_not_contact_at = coalesce(do_not_contact_at, now()),
      do_not_contact_reason = coalesce(do_not_contact_reason, left('Declined a draft-first invite on the claim page: ' || coalesce(p_reason, ''), 200))
  where id = d.prospect_id and not do_not_contact;
  return true;
end;
$$;
revoke all on function public.decline_draft_first_invite(text, text) from public, anon, authenticated;
grant execute on function public.decline_draft_first_invite(text, text) to service_role;

-- 4 ---------------------------------------------------------------------------
create or replace function public.purge_expired_vendor_listing_drafts()
returns void
language sql
security definer
set search_path to ''
as $$
  delete from public.vendor_listing_drafts
  where claimed_at is null
    and (expires_at < now() - interval '30 days'
         or (prepared_basis = 'draft_first_invite' and (revoked_at is not null or expires_at < now() - interval '7 days')));
$$;
revoke all on function public.purge_expired_vendor_listing_drafts() from public, anon, authenticated;

-- 5 ---------------------------------------------------------------------------
-- The deploy gate (scripts/release/check-db-ready.mjs) asks for this one too:
-- the app reads prepared_basis.
do $readiness$
declare
  def text;
begin
  def := pg_get_functiondef('public.release_readiness()'::regprocedure);
  if position('20261214090000_draft_first_invites' in def) = 0 then
    def := replace(def,
      '  );' || chr(10) || '$function$',
      '    ,' || chr(10)
      || '    ''20261214090000_draft_first_invites'',' || chr(10)
      || '      exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace ns on ns.oid = p.pronamespace' || chr(10)
      || '              where ns.nspname = ''public'' and p.proname = ''prepare_draft_first_invite'')' || chr(10)
      || '      and exists (select 1 from information_schema.columns where table_schema = ''public''' || chr(10)
      || '                  and table_name = ''vendor_listing_drafts'' and column_name = ''prepared_basis'')' || chr(10)
      || '  );' || chr(10) || '$function$');
    if position('20261214090000_draft_first_invites' in def) = 0 then
      raise exception 'release_readiness() has an unexpected shape; not patched';
    end if;
    execute def;
  end if;
end;
$readiness$;
