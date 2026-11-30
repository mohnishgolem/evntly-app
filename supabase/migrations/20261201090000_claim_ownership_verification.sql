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
--   2. Without an email, any verified account may claim, but gets a code
--      (channel_code) to send from the business's own Instagram, Facebook or
--      website email; an admin confirms where it came from.
--   3. A listing tied to an assisted claim can't be approved (insert, status
--      change or owner change) until ownership is verified.
--   4. Claims go through reserve_listing_draft (row lock): single use,
--      idempotent for the same user, bound to the CURRENT link token (a
--      replaced or revoked link stops working even mid-claim), never after
--      expiry. The listing is linked to its draft by a trigger in the SAME
--      transaction that creates the listing, so the link can't be lost.
--   5. A claim can be released only while no listing exists for it. Stale
--      reservations (2 h, no listing) are released by pg_cron.
--   6. Once an assisted draft is claimed it can't be deleted, and its claim
--      and ownership fields can't be rewritten; verification and rejection
--      are one-way. So cleanup, expiry, purge or a stray update can't open
--      the approval gate.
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
-- Rollback: supabase/rollbacks/20261201090000_claim_ownership_verification.down.sql
-- (keeps the approval gate, the guard and the audit history).

-- ── Columns ──────────────────────────────────────────────────────────────
alter table public.vendor_listing_drafts
  add column if not exists prospect_id uuid references public.vendor_prospects (id) on delete set null,
  add column if not exists email_source text check (email_source in ('owner_provided', 'published')),
  add column if not exists ownership_method text check (ownership_method in ('email_match', 'email_review', 'channel_code')),
  -- Shown to the claimant so they can send it from the business's channel.
  -- Only meaningful when it ARRIVES from the business's own account, which a
  -- person checks; service role only.
  add column if not exists ownership_code text check (ownership_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  add column if not exists ownership_verified_at timestamptz,
  add column if not exists ownership_verified_by uuid references auth.users (id) on delete set null,
  add column if not exists ownership_note text check (ownership_note is null or char_length(ownership_note) between 5 and 500),
  add column if not exists ownership_rejected_at timestamptz;

-- Existing prepared drafts were made with "the email the owner wants to use".
update public.vendor_listing_drafts set email_source = 'owner_provided'
where origin = 'assisted' and email is not null and email_source is null;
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
  on public.vendor_listing_drafts (lower(btrim(data ->> 'businessName')))
  where origin = 'assisted' and claimed_at is null and revoked_at is null;
create unique index if not exists vendor_listing_drafts_open_instagram_uq
  on public.vendor_listing_drafts (lower(btrim(data ->> 'instagram', ' @')))
  where origin = 'assisted' and claimed_at is null and revoked_at is null and btrim(coalesce(data ->> 'instagram', ''), ' @') <> '';
create unique index if not exists vendor_listing_drafts_open_prospect_uq
  on public.vendor_listing_drafts (prospect_id)
  where origin = 'assisted' and claimed_at is null and revoked_at is null and prospect_id is not null;
create index if not exists vendor_listing_drafts_provider_idx on public.vendor_listing_drafts (provider_id) where provider_id is not null;
create index if not exists vendor_listing_drafts_claimed_by_idx on public.vendor_listing_drafts (claimed_by) where claimed_by is not null;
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
    'claim_released', 'listing_linked', 'ownership_verified', 'ownership_rejected', 'removal_requested'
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

  if old.origin = 'assisted' and old.claimed_at is not null then
    if new.origin is distinct from old.origin then
      raise exception 'A claimed prepared draft can''t change origin.' using errcode = 'P0001';
    end if;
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
       or new.ownership_code is distinct from old.ownership_code
       or (old.provider_id is not null and new.provider_id is distinct from old.provider_id
           -- …except the foreign key clearing it because the listing was deleted.
           and not (new.provider_id is null and not exists (select 1 from public.service_providers sp where sp.id = old.provider_id))) then
      raise exception 'The claim and ownership record of a prepared draft can''t be rewritten.' using errcode = 'P0001';
    end if;
    if (old.ownership_verified_at is not null and new.ownership_verified_at is distinct from old.ownership_verified_at)
       or (old.ownership_rejected_at is not null and new.ownership_rejected_at is distinct from old.ownership_rejected_at) then
      raise exception 'An ownership decision can''t be changed or undone.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_vendor_listing_drafts() from public, anon, authenticated;
drop trigger if exists trg_vendor_listing_drafts_guard on public.vendor_listing_drafts;
create trigger trg_vendor_listing_drafts_guard
  before update or delete on public.vendor_listing_drafts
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
  update public.vendor_listing_drafts
  set provider_id = new.id, updated_at = now()
  where claimed_by = new.owner_user_id and claimed_at is not null and provider_id is null
  returning id into d;
  if d is not null then
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action) values (d, new.owner_user_id, 'listing_linked');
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
  ig text := lower(btrim(coalesce(p_data ->> 'instagram', ''), ' @'));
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
  if exists (
    select 1 from public.service_providers sp
    where lower(btrim(sp.name)) = nm and not coalesce(sp.is_demo, false)
      -- A listing whose claim we rejected (not the owner) doesn't count.
      and not exists (select 1 from public.vendor_listing_drafts r where r.provider_id = sp.id and r.ownership_rejected_at is not null)
  ) then
    raise exception 'This business already has an Evntly listing.' using errcode = '23505';
  end if;

  -- An expired, unclaimed draft for the same business makes way for a new one.
  update public.vendor_listing_drafts
  set revoked_at = now(), updated_at = now()
  where origin = 'assisted' and claimed_at is null and revoked_at is null and expires_at <= now()
    and (lower(btrim(data ->> 'businessName')) = nm
         or (ig <> '' and lower(btrim(coalesce(data ->> 'instagram', ''), ' @')) = ig)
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
-- Returns status: claimed | resumed | saved | taken | closed | replaced | forbidden | not_found
create or replace function public.reserve_listing_draft(
  p_draft_id uuid, p_user_id uuid, p_user_email text, p_token_hash text, p_code text
)
returns table (status text, ownership_method text, ownership_code text, provider_id text)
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
  if not found then return query select 'not_found', null::text, null::text, null::text; return; end if;

  if d.claimed_at is not null then
    if d.claimed_by = p_user_id and d.provider_id is null then
      insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action) values (d.id, p_user_id, 'claim_resumed');
      return query select 'resumed', d.ownership_method, d.ownership_code, null::text;
    elsif d.claimed_by = p_user_id then
      return query select 'saved', d.ownership_method, d.ownership_code, d.provider_id;
    else
      return query select 'taken', null::text, null::text, null::text;
    end if;
    return;
  end if;

  if d.revoked_at is not null or d.expires_at <= now() then
    return query select 'closed', null::text, null::text, null::text; return;
  end if;
  if p_token_hash is not null and p_token_hash <> d.token_hash then
    return query select 'replaced', null::text, null::text, null::text; return;
  end if;
  -- Found by email (no link): only that email. Prepared drafts tied to an
  -- email: only that email, link or not. Self drafts: whoever holds the link.
  if em = ''
     or (p_token_hash is null and (d.email is null or lower(btrim(d.email)) <> em))
     or (d.origin = 'assisted' and d.email is not null and lower(btrim(d.email)) <> em) then
    return query select 'forbidden', null::text, null::text, null::text; return;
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
  return query select 'claimed', m, case when m = 'channel_code' then p_code end, null::text;
end;
$$;
revoke all on function public.reserve_listing_draft(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.reserve_listing_draft(uuid, uuid, text, text, text) to service_role;

-- ── Release (5) ──────────────────────────────────────────────────────────
-- Only by the claimant (or the sweeper), only while no listing exists for it.
create or replace function public.release_listing_draft(p_draft_id uuid, p_user_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
begin
  select * into d from public.vendor_listing_drafts where id = p_draft_id for update;
  if not found or d.claimed_at is null or d.provider_id is not null
     or (p_user_id is not null and d.claimed_by is distinct from p_user_id)
     or exists (select 1 from public.service_providers sp where sp.owner_user_id = d.claimed_by and sp.created_at >= d.claimed_at) then
    return false;
  end if;
  update public.vendor_listing_drafts
  set claimed_by = null, claimed_at = null, ownership_method = null, ownership_code = null, ownership_verified_at = null, updated_at = now()
  where id = d.id;
  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (d.id, p_user_id, 'claim_released', left(p_reason, 500));
  return true;
end;
$$;
revoke all on function public.release_listing_draft(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.release_listing_draft(uuid, uuid, text) to service_role;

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
    select id from public.vendor_listing_drafts
    where claimed_at is not null and provider_id is null and claimed_at < now() - interval '2 hours'
  loop
    if public.release_listing_draft(r.id, null, 'stale reservation: no listing after 2 hours') then n := n + 1; end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.release_stale_draft_claims() from public, anon, authenticated;
select cron.schedule('release-stale-draft-claims', '*/30 * * * *', $$select public.release_stale_draft_claims()$$);
