-- Claim links for owners we only know by Instagram, Facebook or website,
-- with ownership verification enforced by the database (Dec 2026).
--
-- NOT APPLIED. Needs Sai's approval before it touches production.
--
-- Why: 41 prospects told us they're interested, 36 through Instagram or
-- Facebook with no email on file. Prepared ("assisted") drafts required the
-- owner's email up front, because a verified matching email was the ONLY
-- proof of ownership, so the people who said yes couldn't get a claim link.
--
-- Rules the database enforces, whatever the app does:
--   1. Prepared drafts may have no email. Permission (who, how, when) is
--      still required. If an email is given, we record WHERE it came from:
--        owner_provided  the owner gave it to us in our conversation:
--                        claiming with it verifies ownership at once;
--        published       found on their website or a directory: claiming
--                        with it still needs an admin check (email_review).
--      A published address never proves ownership on its own.
--   2. Without an email, any verified account may claim (channel_code). We
--      then send a code INTO the business's own Instagram/Facebook thread or
--      website email (an admin pastes a prepared message; nothing is sent
--      automatically) and the claimant types it in: proof they can read the
--      business's channel. 5 wrong tries lock it for an admin to review.
--      The claimant never sees the code.
--   3. A listing tied to an assisted claim can't be approved (insert, status
--      change or owner change) until ownership is verified.
--   4. Claims go through reserve_listing_draft (row lock): single use,
--      idempotent for the same user, bound to the CURRENT link token (a
--      replaced or revoked link stops working even mid-claim), never after
--      expiry. The listing is linked to its draft by a trigger in the SAME
--      transaction that creates the listing, so the link can't be lost.
--   5. The app never releases a claim (a request still creating the listing
--      could lose its link). Only the sweeper releases, after 2 hours with no
--      listing; a retry by the same user resumes the claim. One open claim per
--      account, and none for an account that already has a listing.
--   6. A prepared draft's identity is frozen at insert: origin, email, email
--      source, prospect, permission and a snapshot of the business name,
--      Instagram and website the admin checked (prepared_identity, what the
--      ownership check is judged against: the claimant may edit the listing
--      copy, not this). Once claimed it can't be deleted and its claim and
--      ownership fields can't be rewritten; decisions are one-way.
--   7. One open prepared draft per business name, per Instagram handle and
--      per prospect (unique indexes); prepare_assisted_draft also refuses a
--      business that already has a listing (advisory lock, so two admins
--      preparing at once can't both succeed) and do-not-contact prospects.
--   8. Every step is written to vendor_listing_draft_events (service role
--      only; kept when a draft is purged).
--
-- Deploy order: this migration, then the app. The previous app keeps
-- working: claims it makes (only ever by the owner's own email) are filled in
-- as email_match by a compatibility trigger.
--
-- Rollback: supabase/rollbacks/20261201100000_claim_ownership_verification.down.sql
-- (keeps the approval gate, the guard and the audit history).

-- ── Columns ──────────────────────────────────────────────────────────────
alter table public.vendor_listing_drafts
  add column if not exists prospect_id uuid references public.vendor_prospects (id) on delete set null,
  add column if not exists email_source text check (email_source in ('owner_provided', 'published')),
  add column if not exists ownership_method text check (ownership_method in ('email_match', 'email_review', 'channel_code')),
  -- We send it into the business's OWN existing thread (never to the
  -- claimant, never in the claim link); the claimant types it in. Service
  -- role only, never returned to the claimant's request path. Valid only
  -- once marked sent, for 72 hours; an admin can replace it.
  add column if not exists ownership_code text check (ownership_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  add column if not exists ownership_verified_at timestamptz,
  add column if not exists ownership_verified_by uuid references auth.users (id) on delete set null,
  add column if not exists ownership_note text check (ownership_note is null or char_length(ownership_note) between 5 and 500),
  add column if not exists ownership_rejected_at timestamptz,
  add column if not exists ownership_attempts integer not null default 0 check (ownership_attempts between 0 and 5),
  add column if not exists ownership_code_sent_at timestamptz,
  add column if not exists prepared_identity jsonb check (prepared_identity is null or jsonb_typeof(prepared_identity) = 'object');

-- "@Name", "instagram.com/name/", "https://www.instagram.com/name?x" → "name".
create or replace function public.normalize_instagram(v text)
returns text
language sql
immutable
set search_path to ''
as $$
  -- Null unless what's left is a real handle (so other URLs never collide).
  select h from (
    select lower(regexp_replace(
      regexp_replace(btrim(coalesce(v, '')), '^(https?://)?((www|m)\.)?(instagram\.com|instagr\.am)/', '', 'i'),
      '^@|[/?#].*$', '', 'g')) as h
  ) x
  where h ~ '^[a-z0-9._]{1,30}$';
$$;

-- Existing prepared drafts were made with "the email the owner wants to use".
update public.vendor_listing_drafts set email_source = 'owner_provided'
where origin = 'assisted' and email is not null and email_source is null;
update public.vendor_listing_drafts
set prepared_identity = jsonb_build_object('businessName', data ->> 'businessName', 'instagram', data ->> 'instagram', 'website', data ->> 'website')
where origin = 'assisted' and prepared_identity is null;
-- …and any already claimed by the previous app were email matches.
update public.vendor_listing_drafts
set ownership_method = 'email_match', ownership_verified_at = claimed_at
where origin = 'assisted' and claimed_at is not null and ownership_method is null and email is not null;

-- ── Constraints ──────────────────────────────────────────────────────────
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_assisted_permission;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_assisted_permission check (
  origin <> 'assisted'
  or (permission_note is not null and permission_at is not null and created_by is not null
      and (email is null or email_source is not null))
);
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_claim_ownership;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_claim_ownership check (
  origin <> 'assisted' or claimed_at is null or (
    ownership_method is not null
    and (ownership_method <> 'channel_code' or ownership_code is not null)
    and (ownership_method <> 'email_match' or (ownership_verified_at is not null and email_source = 'owner_provided'))
  )
);
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_verified_xor_rejected;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_verified_xor_rejected
  check (ownership_verified_at is null or ownership_rejected_at is null);

-- ── Indexes (7) ──────────────────────────────────────────────────────────
create unique index if not exists vendor_listing_drafts_open_business_uq
  on public.vendor_listing_drafts (lower(btrim(prepared_identity ->> 'businessName')))
  where origin = 'assisted' and claimed_at is null and revoked_at is null;
create unique index if not exists vendor_listing_drafts_open_instagram_uq
  on public.vendor_listing_drafts (public.normalize_instagram(prepared_identity ->> 'instagram'))
  where origin = 'assisted' and claimed_at is null and revoked_at is null and public.normalize_instagram(prepared_identity ->> 'instagram') is not null;
create unique index if not exists vendor_listing_drafts_open_prospect_uq
  on public.vendor_listing_drafts (prospect_id)
  where origin = 'assisted' and claimed_at is null and revoked_at is null and prospect_id is not null;
create index if not exists vendor_listing_drafts_provider_idx on public.vendor_listing_drafts (provider_id) where provider_id is not null;
create index if not exists vendor_listing_drafts_claimed_by_idx on public.vendor_listing_drafts (claimed_by) where claimed_by is not null;
-- One open (not yet listed) claim per account. The previous app could leave a
-- claim unlinked when it couldn't read the new listing back: link those first.
update public.vendor_listing_drafts d
set provider_id = (select sp.id from public.service_providers sp where sp.owner_user_id = d.claimed_by order by sp.created_at limit 1)
where d.claimed_at is not null and d.provider_id is null
  and exists (select 1 from public.service_providers sp where sp.owner_user_id = d.claimed_by);
create unique index if not exists vendor_listing_drafts_one_open_claim_uq
  on public.vendor_listing_drafts (claimed_by) where claimed_at is not null and provider_id is null;
create index if not exists vendor_listing_drafts_ownership_pending_idx on public.vendor_listing_drafts (claimed_at)
  where origin = 'assisted' and claimed_at is not null and ownership_verified_at is null and ownership_rejected_at is null;

-- ── Audit log (8) ────────────────────────────────────────────────────────
create table if not exists public.vendor_listing_draft_events (
  id bigserial primary key,
  -- Kept when an expired draft is purged, so the history survives.
  draft_id uuid references public.vendor_listing_drafts (id) on delete set null,
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in (
    'prepared', 'edited', 'link_issued', 'link_revoked', 'link_opened', 'claimed', 'claim_resumed',
    'claim_released', 'listing_linked', 'code_sent', 'code_failed', 'code_replaced', 'ownership_verified', 'ownership_rejected', 'removal_requested'
  )),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists vendor_listing_draft_events_draft_idx on public.vendor_listing_draft_events (draft_id, created_at desc);
alter table public.vendor_listing_draft_events enable row level security;
revoke all on public.vendor_listing_draft_events from public, anon, authenticated;
revoke all on sequence public.vendor_listing_draft_events_id_seq from public, anon, authenticated;

-- ── Guard (6) + previous-app compatibility ───────────────────────────────
create or replace function public.guard_vendor_listing_drafts()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.origin = 'assisted' then
      -- Previous app version's form asked for "the email the owner wants to use".
      if new.email is not null and new.email_source is null then new.email_source := 'owner_provided'; end if;
      new.prepared_identity := coalesce(new.prepared_identity, jsonb_build_object(
        'businessName', new.data ->> 'businessName', 'instagram', new.data ->> 'instagram', 'website', new.data ->> 'website'));
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.origin = 'assisted' and old.claimed_at is not null then
      raise exception 'A claimed prepared draft can''t be deleted: it holds the ownership record for its listing.' using errcode = 'P0001';
    end if;
    return old;
  end if;

  -- Previous app version: claims an email-bound draft (owner's own email
  -- only) without ownership fields. Never for drafts without an email.
  if new.origin = 'assisted' and new.claimed_at is not null and old.claimed_at is null
     and new.ownership_method is null and new.email is not null and new.email_source = 'owner_provided' then
    new.ownership_method := 'email_match';
    new.ownership_verified_at := new.claimed_at;
  end if;

  if new.origin is distinct from old.origin then
    raise exception 'A draft can''t change origin.' using errcode = 'P0001';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'A revoked link can''t be restored. Prepare a new draft.' using errcode = 'P0001';
  end if;
  -- A new link for a vendor's own draft also drops the account it was linked
  -- to (#110's pending_user_id), unless this same update sets one: otherwise
  -- that account could still save it without the new link (re-review S1/S3).
  -- Via jsonb, so this also works where #110's columns don't exist.
  if old.origin = 'self' and new.token_hash is distinct from old.token_hash
     and (to_jsonb(new) -> 'pending_user_id') is not distinct from (to_jsonb(old) -> 'pending_user_id') then
    new := jsonb_populate_record(new, jsonb_build_object('pending_user_id', null, 'pending_at', null));
  end if;
  if new.provider_id is not null and new.claimed_at is null then
    raise exception 'Only a claimed draft can be linked to a listing.' using errcode = 'P0001';
  end if;
  if old.origin = 'assisted' and (
       new.email is distinct from old.email or new.email_source is distinct from old.email_source
       or new.prospect_id is distinct from old.prospect_id or new.prepared_identity is distinct from old.prepared_identity
       or new.permission_note is distinct from old.permission_note or new.permission_at is distinct from old.permission_at
       or new.created_by is distinct from old.created_by) then
    raise exception 'A prepared draft''s owner details and permission record can''t be changed. Revoke it and prepare a new one.' using errcode = 'P0001';
  end if;

  if old.origin = 'assisted' and old.claimed_at is not null then
    -- Released (only possible while no listing is linked): everything resets together.
    if new.claimed_at is null then
      if old.provider_id is not null then
        raise exception 'This claim has a listing; it can''t be released.' using errcode = 'P0001';
      end if;
      if new.ownership_verified_at is not null or new.ownership_rejected_at is not null then
        raise exception 'A released claim can''t keep an ownership decision.' using errcode = 'P0001';
      end if;
      return new;
    end if;
    if (new.claimed_by is distinct from old.claimed_by
         -- …except the foreign key clearing it because the account was deleted.
         and not (new.claimed_by is null and not exists (select 1 from auth.users u where u.id = old.claimed_by)))
       or new.claimed_at is distinct from old.claimed_at
       or new.ownership_method is distinct from old.ownership_method
       -- …a code changes only through admin_ownership_action('replace_code').
       or (new.ownership_code is distinct from old.ownership_code
           and coalesce(current_setting('evntly.replacing_code', true), '') <> new.id::text)
       or (old.provider_id is not null and new.provider_id is distinct from old.provider_id
           -- …except the foreign key clearing it because the listing was deleted.
           and not (new.provider_id is null and not exists (select 1 from public.service_providers sp where sp.id = old.provider_id))) then
      raise exception 'The claim and ownership record of a prepared draft can''t be rewritten.' using errcode = 'P0001';
    end if;
    if (old.ownership_verified_at is not null and new.ownership_verified_at is distinct from old.ownership_verified_at)
       or (old.ownership_rejected_at is not null and new.ownership_rejected_at is distinct from old.ownership_rejected_at) then
      raise exception 'An ownership decision can''t be changed or undone.' using errcode = 'P0001';
    end if;
    -- Every decision on a code or review claim names who made it and why.
    if new.ownership_method in ('channel_code', 'email_review')
       and ((new.ownership_verified_at is not null and old.ownership_verified_at is null)
            or (new.ownership_rejected_at is not null and old.ownership_rejected_at is null))
       and (new.ownership_note is null
            or (new.ownership_verified_at is not null and new.ownership_verified_by is null)) then
      raise exception 'An ownership decision needs who made it and a note.' using errcode = 'P0001';
    end if;
    -- A code claim is verified by the claimant typing the code, or by an
    -- admin only after the claimant is locked out (5 wrong codes). The only
    -- other way is the documented manual override (rollback file), which
    -- still records who and why.
    if new.ownership_method = 'channel_code' and new.ownership_verified_at is not null and old.ownership_verified_at is null
       and new.ownership_verified_by is distinct from new.claimed_by and old.ownership_attempts < 5
       and coalesce(current_setting('evntly.ownership_override', true), '') <> new.id::text then
      raise exception 'A code claim is verified by the claimant''s code, or by an admin after lockout.' using errcode = 'P0001';
    end if;
    -- Wrong tries only ever go up one at a time (reset only with a new code).
    if new.ownership_attempts > old.ownership_attempts + 1
       or (new.ownership_attempts < old.ownership_attempts
           and coalesce(current_setting('evntly.replacing_code', true), '') <> new.id::text) then
      raise exception 'Code tries can''t be rewritten.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_vendor_listing_drafts() from public, anon, authenticated;
drop trigger if exists trg_vendor_listing_drafts_guard on public.vendor_listing_drafts;
create trigger trg_vendor_listing_drafts_guard
  before insert or update or delete on public.vendor_listing_drafts
  for each row execute function public.guard_vendor_listing_drafts();

-- ── Approval gate (3) ────────────────────────────────────────────────────
create or replace function public.enforce_claim_ownership_on_approval()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.status = 'approved'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved' or old.owner_user_id is distinct from new.owner_user_id)
     and exists (
       select 1 from public.vendor_listing_drafts d
       where d.origin = 'assisted' and d.claimed_at is not null and d.ownership_verified_at is null
         -- By claimant too: blocks every listing of an account holding an
         -- unverified or rejected claim (one listing per account).
         and (d.provider_id = new.id or d.claimed_by = new.owner_user_id)
     ) then
    raise exception 'This listing can''t be approved yet: it was claimed from a prepared draft and the owner hasn''t proven they own the business. Check it in Admin → Vendor drafts.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_claim_ownership_on_approval() from public, anon, authenticated;
drop trigger if exists trg_service_providers_claim_ownership_gate on public.service_providers;
create trigger trg_service_providers_claim_ownership_gate
  before insert or update of status, owner_user_id on public.service_providers
  for each row execute function public.enforce_claim_ownership_on_approval();

-- ── Link the listing to its claim in the same transaction (4) ────────────
create or replace function public.link_claimed_draft_to_listing()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  d uuid;
begin
  -- At most one open claim per account (unique index), so at most one row.
  update public.vendor_listing_drafts
  set provider_id = new.id, updated_at = now()
  where id = (select x.id from public.vendor_listing_drafts x
              where x.claimed_by = new.owner_user_id and x.claimed_at is not null and x.provider_id is null
              order by x.claimed_at desc limit 1)
    -- Repeated on the row itself: if the sweeper releases it while we wait
    -- for its lock, Postgres re-checks THESE against the released row and
    -- skips it (the subquery alone isn't re-checked).
    and claimed_by = new.owner_user_id and claimed_at is not null and provider_id is null
  returning id into d;
  if d is not null then
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action) values (d, new.owner_user_id, 'listing_linked');
  elsif exists (
    -- This account's claim was released by the sweeper while this listing
    -- was being created: refuse, so it can't exist unlinked.
    select 1 from public.vendor_listing_draft_events e
    where e.action = 'claim_released' and e.note = 'stale reservation: claimant ' || new.owner_user_id::text
      -- Released while this transaction was running. The sweeper's own
      -- transaction may have started a moment before ours (its timestamp is
      -- its start), so allow a minute; older releases don't block anything.
      and e.created_at >= transaction_timestamp() - interval '1 minute'
  ) then
    raise exception 'Your claim on this listing expired while saving. Open the link again to continue.' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
revoke all on function public.link_claimed_draft_to_listing() from public, anon, authenticated;
drop trigger if exists trg_service_providers_link_claimed_draft on public.service_providers;
create trigger trg_service_providers_link_claimed_draft
  after insert on public.service_providers
  for each row execute function public.link_claimed_draft_to_listing();

-- ── Prepare (7) ──────────────────────────────────────────────────────────
-- Service role only (the admin action checks admin + MFA first).
create or replace function public.prepare_assisted_draft(
  p_token_hash text, p_data jsonb, p_email text, p_email_source text, p_prospect_id uuid,
  p_created_by uuid, p_permission_note text, p_permission_at timestamptz, p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  nm text := lower(btrim(coalesce(p_data ->> 'businessName', '')));
  ig text := public.normalize_instagram(p_data ->> 'instagram');
  new_id uuid;
begin
  if char_length(nm) < 2 then raise exception 'Add the business name.' using errcode = '22023'; end if;
  -- Two admins preparing the same business at once: one waits for the other.
  perform pg_advisory_xact_lock(hashtextextended('vendor-business:' || nm, 0));

  if p_prospect_id is not null and exists (
    select 1 from public.vendor_prospects p where p.id = p_prospect_id and p.do_not_contact
  ) then
    raise exception 'This prospect is on the do-not-contact list.' using errcode = 'P0001';
  end if;
  if ig is not null and exists (
    select 1 from public.vendor_prospects p where p.do_not_contact and public.normalize_instagram(p.instagram) = ig
  ) then
    raise exception 'This business (by Instagram) is on the do-not-contact list.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.service_providers sp
    where (lower(btrim(sp.name)) = nm
           or (ig is not null and sp.social_link ~* 'instagram\.com/' and public.normalize_instagram(sp.social_link) = ig))
      and not coalesce(sp.is_demo, false)
      -- A listing whose claim we rejected (not the owner) doesn't count.
      and not exists (select 1 from public.vendor_listing_drafts r where r.provider_id = sp.id and r.ownership_rejected_at is not null)
  ) then
    raise exception 'This business already has an Evntly listing.' using errcode = '23505';
  end if;

  -- An expired, unclaimed draft for the same business makes way for a new one.
  update public.vendor_listing_drafts
  set revoked_at = now(), updated_at = now()
  where origin = 'assisted' and claimed_at is null and revoked_at is null and expires_at <= now()
    and (lower(btrim(prepared_identity ->> 'businessName')) = nm
         or (ig is not null and public.normalize_instagram(prepared_identity ->> 'instagram') = ig)
         or (p_prospect_id is not null and prospect_id = p_prospect_id));

  insert into public.vendor_listing_drafts
    (token_hash, origin, data, email, email_source, prospect_id, created_by, permission_note, permission_at, expires_at)
  values
    (p_token_hash, 'assisted', p_data, nullif(btrim(p_email), ''), case when nullif(btrim(p_email), '') is null then null else p_email_source end,
     p_prospect_id, p_created_by, p_permission_note, p_permission_at, p_expires_at)
  returning id into new_id;

  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note) values
    (new_id, p_created_by, 'prepared', case when p_email is null or btrim(p_email) = '' then 'no email: channel code' else 'email: ' || p_email_source end),
    (new_id, p_created_by, 'link_issued', null);
  return new_id;
end;
$$;
revoke all on function public.prepare_assisted_draft(text, jsonb, text, text, uuid, uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.prepare_assisted_draft(text, jsonb, text, text, uuid, uuid, text, timestamptz, timestamptz) to service_role;

-- ── Claim (4) ────────────────────────────────────────────────────────────
-- p_token_hash: the hash of the link the claimant holds (cookie); null when
-- the draft was found by the claimant's verified email instead.
-- p_code: a fresh code from the app, used only for a channel_code claim.
-- Returns status: claimed | resumed | saved | taken | closed | replaced | forbidden
--                 | has_listing | other_claim | not_found
-- The code is never returned: it goes to the business's own channel only.
drop function if exists public.reserve_listing_draft(uuid, uuid, text, text, text);
create function public.reserve_listing_draft(
  p_draft_id uuid, p_user_id uuid, p_user_email text, p_token_hash text, p_code text
)
returns table (status text, ownership_method text, provider_id text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
  em text := lower(btrim(coalesce(p_user_email, '')));
  m text;
  v timestamptz;
begin
  select * into d from public.vendor_listing_drafts where id = p_draft_id for update;
  if not found then return query select 'not_found', null::text, null::text; return; end if;

  if d.claimed_at is not null then
    if d.claimed_by = p_user_id and d.provider_id is null then
      insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action) values (d.id, p_user_id, 'claim_resumed');
      return query select 'resumed', d.ownership_method, null::text;
    elsif d.claimed_by = p_user_id then
      return query select 'saved', d.ownership_method, d.provider_id;
    else
      return query select 'taken', null::text, null::text;
    end if;
    return;
  end if;

  if d.revoked_at is not null or d.expires_at <= now() then
    return query select 'closed', null::text, null::text; return;
  end if;
  if p_token_hash is not null and p_token_hash <> d.token_hash then
    return query select 'replaced', null::text, null::text; return;
  end if;
  -- Found by email (no link): only that email. Prepared drafts tied to an
  -- email: only that email, link or not. Self drafts: whoever holds the link,
  -- or the account the draft was linked to when it signed up on that browser
  -- (#110, 20261202090000_vendor_draft_pending_owner: verified accounts, self
  -- drafts only). Read through to_jsonb so this also works before #110's column.
  if em = ''
     or (p_token_hash is null and (d.email is null or lower(btrim(d.email)) <> em)
         and not coalesce(d.origin = 'self' and (to_jsonb(d) ->> 'pending_user_id') = p_user_id::text, false))
     or (d.origin = 'assisted' and d.email is not null and lower(btrim(d.email)) <> em) then
    return query select 'forbidden', null::text, null::text; return;
  end if;
  -- One listing per account; one open claim per account.
  if exists (select 1 from public.service_providers sp where sp.owner_user_id = p_user_id) then
    return query select 'has_listing', null::text, null::text; return;
  end if;
  if exists (select 1 from public.vendor_listing_drafts x where x.claimed_by = p_user_id and x.provider_id is null and x.id <> d.id) then
    return query select 'other_claim', null::text, null::text; return;
  end if;

  if d.origin = 'assisted' then
    if d.email is not null and d.email_source = 'owner_provided' then
      m := 'email_match'; v := now();
    elsif d.email is not null then
      m := 'email_review';
    else
      if p_code is null or p_code !~ '^[A-HJ-NP-Z2-9]{6}$' then raise exception 'A valid code is required.' using errcode = '22023'; end if;
      m := 'channel_code';
    end if;
  end if;

  update public.vendor_listing_drafts
  set claimed_by = p_user_id, claimed_at = now(), updated_at = now(),
      ownership_method = m, ownership_code = case when m = 'channel_code' then p_code end, ownership_verified_at = v
  where id = d.id;
  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (d.id, p_user_id, 'claimed', coalesce('ownership: ' || m, 'self draft'));
  if m = 'email_match' then
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
    values (d.id, p_user_id, 'ownership_verified', 'claimant''s verified email is the one the owner gave us');
  end if;
  return query select 'claimed', m, null::text;
end;
$$;
revoke all on function public.reserve_listing_draft(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.reserve_listing_draft(uuid, uuid, text, text, text) to service_role;

-- ── Release (5) ──────────────────────────────────────────────────────────
-- Only stale reservations: claimed over 2 hours ago, no listing, not rejected.
-- Never called by the app: a request still creating the listing must not
-- have its claim released under it.
create or replace function public.release_stale_draft_claims()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select d.id, d.claimed_by from public.vendor_listing_drafts d
    where d.claimed_at is not null and d.provider_id is null and d.ownership_rejected_at is null
      and d.ownership_attempts < 5 -- locked for an admin: never reset by the sweeper
      and d.claimed_at < now() - interval '2 hours'
      and not exists (select 1 from public.service_providers sp where sp.owner_user_id = d.claimed_by)
  loop
    begin
      update public.vendor_listing_drafts
      set claimed_by = null, claimed_at = null, ownership_method = null, ownership_code = null, ownership_verified_at = null,
          ownership_verified_by = null, ownership_note = null, ownership_attempts = 0, ownership_code_sent_at = null, updated_at = now()
      where id = r.id and provider_id is null and claimed_by = r.claimed_by;
      if not found then continue; end if; -- linked while we waited: not released
      insert into public.vendor_listing_draft_events (draft_id, action, note)
      values (r.id, 'claim_released', 'stale reservation: claimant ' || r.claimed_by::text);
      n := n + 1;
    exception when others then
      raise warning 'release_stale_draft_claims: % skipped: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end;
$$;
revoke all on function public.release_stale_draft_claims() from public, anon, authenticated;

-- ── Code check (2) ───────────────────────────────────────────────────────
-- The claimant types the code we sent to the business's channel.
-- Returns: verified | wrong | locked | not_sent | expired | none
-- not_sent / expired don't use up a try.
create or replace function public.verify_ownership_code(p_user_id uuid, p_code text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
begin
  select * into d from public.vendor_listing_drafts
  where claimed_by = p_user_id and origin = 'assisted' and ownership_method = 'channel_code'
    and ownership_verified_at is null and ownership_rejected_at is null
  order by claimed_at desc limit 1
  for update;
  if not found then return 'none'; end if;
  if d.ownership_attempts >= 5 then return 'locked'; end if;
  if d.ownership_code_sent_at is null then return 'not_sent'; end if;
  if d.ownership_code_sent_at < now() - interval '72 hours' then return 'expired'; end if;
  if p_code is null or upper(p_code) <> d.ownership_code then
    update public.vendor_listing_drafts set ownership_attempts = ownership_attempts + 1, updated_at = now() where id = d.id;
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action) values (d.id, p_user_id, 'code_failed');
    return case when d.ownership_attempts + 1 >= 5 then 'locked' else 'wrong' end;
  end if;
  update public.vendor_listing_drafts
  set ownership_verified_at = now(), ownership_verified_by = p_user_id,
      ownership_note = 'claimant entered the code we sent to the business''s own channel', updated_at = now()
  where id = d.id;
  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (d.id, p_user_id, 'ownership_verified', 'code sent to the business''s channel, entered by the claimant');
  return 'verified';
end;
$$;
revoke all on function public.verify_ownership_code(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_ownership_code(uuid, text) to service_role;

-- ── Admin decisions (S2/S3 of the 1 Dec independent review) ──────────────
-- One call per admin decision: the row change and its audit event commit
-- together, or neither does. Actions:
--   code_sent    the admin pasted THIS code (p_code must match) into the
--                business's own thread; starts the 72-hour window
--   replace_code a new code (p_code), e.g. the old one went to the wrong
--                thread or expired; resets tries and "sent"
--   verify       email_review claims; channel_code only after lockout
--   reject       not the owner (permanent; blocks approval)
-- Returns: done | not_waiting | wrong_code | expired | bad_input
create or replace function public.admin_ownership_action(
  p_draft_id uuid, p_admin uuid, p_action text, p_note text, p_code text default null
)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
  note text := btrim(coalesce(p_note, ''));
begin
  if p_admin is null or p_action not in ('code_sent', 'replace_code', 'verify', 'reject')
     or char_length(note) not between 5 and 500 then
    return 'bad_input';
  end if;
  select * into d from public.vendor_listing_drafts
  where id = p_draft_id and origin = 'assisted' and claimed_at is not null
    and ownership_verified_at is null and ownership_rejected_at is null
  for update;
  if not found then return 'not_waiting'; end if;

  if p_action = 'code_sent' then
    if d.ownership_method <> 'channel_code' then return 'not_waiting'; end if;
    if p_code is distinct from d.ownership_code then return 'wrong_code'; end if;
    -- Sent again (a second thread, or they asked): logged, but the 72 hours
    -- still run from the first send. An expired code needs a new one (re-review S4).
    if d.ownership_code_sent_at is not null and d.ownership_code_sent_at < now() - interval '72 hours' then
      return 'expired';
    end if;
    update public.vendor_listing_drafts set ownership_code_sent_at = coalesce(ownership_code_sent_at, now()), updated_at = now() where id = d.id;
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note) values (d.id, p_admin, 'code_sent', note);
  elsif p_action = 'replace_code' then
    if d.ownership_method <> 'channel_code' then return 'not_waiting'; end if;
    if p_code is null or p_code !~ '^[A-HJ-NP-Z2-9]{6}$' or p_code = d.ownership_code then return 'bad_input'; end if;
    perform set_config('evntly.replacing_code', d.id::text, true);
    update public.vendor_listing_drafts
    set ownership_code = p_code, ownership_code_sent_at = null, ownership_attempts = 0, updated_at = now()
    where id = d.id;
    perform set_config('evntly.replacing_code', '', true);
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note) values (d.id, p_admin, 'code_replaced', note);
  elsif p_action = 'verify' then
    if not (d.ownership_method = 'email_review' or (d.ownership_method = 'channel_code' and d.ownership_attempts >= 5)) then
      return 'not_waiting';
    end if;
    update public.vendor_listing_drafts
    set ownership_verified_at = now(), ownership_verified_by = p_admin, ownership_note = note, updated_at = now()
    where id = d.id;
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note) values (d.id, p_admin, 'ownership_verified', note);
  else
    update public.vendor_listing_drafts set ownership_rejected_at = now(), ownership_note = note, updated_at = now() where id = d.id;
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note) values (d.id, p_admin, 'ownership_rejected', note);
  end if;
  return 'done';
end;
$$;
revoke all on function public.admin_ownership_action(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_ownership_action(uuid, uuid, text, text, text) to service_role;
select cron.schedule('release-stale-draft-claims', '*/30 * * * *', $$select public.release_stale_draft_claims()$$);
