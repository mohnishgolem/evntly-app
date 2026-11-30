-- Claim links for owners we only know by Instagram or website (Dec 2026).
--
-- NOT APPLIED. Needs Sai's approval before it touches production.
--
-- Why: 41 prospects told us they're interested, 36 of them through Instagram
-- with no email on file. Prepared ("assisted") drafts required the owner's
-- email up front, because a verified email matching it was the ONLY proof of
-- ownership. So the people who already said yes couldn't be sent a claim link.
--
-- What changes:
--   1. An assisted draft may be prepared without an email (the owner's
--      permission must still be recorded: who, how, when).
--   2. Every claimed assisted draft records HOW ownership is proven:
--        * email_match:  the claimant's verified email is the email the owner
--                        gave us (as before); verified at claim time;
--        * channel_code: anyone with a verified account can claim, but they
--                        get a 6-character code to send from the business's
--                        own Instagram (or the email on its website), i.e.
--                        the channel we contacted them through. An admin
--                        checks where it came from and confirms.
--      A claim link alone never proves ownership.
--   3. A listing made from an assisted draft can't be APPROVED until
--      ownership is verified (trigger, whatever the app does). Until then it
--      is an ordinary private draft listing nobody else can see.
--   4. vendor_listing_draft_events: an audit log of every prepare, link,
--      open, claim, verify, reject and revoke. Service role only.
--   5. prospect_id links a prepared draft to its vendor_prospects row, so the
--      pipeline can show "invited → opened → claimed → verified".
--
-- Single use: the app claims a draft with a conditional update
-- (claimed_at is null, not revoked, not expired), so two people opening the
-- same link can't both claim it. The constraint below makes a claimed
-- assisted draft carry an ownership method, so a claim can't skip the gate.
--
-- Rollback: supabase/rollbacks/20261201090000_claim_ownership_verification.down.sql

-- 1 ---------------------------------------------------------------------------
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_assisted_permission;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_assisted_permission check (
  origin <> 'assisted'
  or (permission_note is not null and permission_at is not null and created_by is not null)
);

-- 2 / 5 -----------------------------------------------------------------------
alter table public.vendor_listing_drafts
  add column if not exists prospect_id uuid references public.vendor_prospects (id) on delete set null,
  add column if not exists ownership_method text check (ownership_method in ('email_match', 'channel_code')),
  -- Shown to the claimant so they can send it from the business's channel.
  -- Not a secret worth hashing: it only matters when it ARRIVES from the
  -- business's own account, which a person checks. Service role only.
  add column if not exists ownership_code text check (ownership_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  add column if not exists ownership_verified_at timestamptz,
  add column if not exists ownership_verified_by uuid references auth.users (id) on delete set null,
  add column if not exists ownership_note text check (ownership_note is null or char_length(ownership_note) between 5 and 500),
  add column if not exists ownership_rejected_at timestamptz;

-- Compatibility with the app version before this one (deploy order: this
-- migration, then the app). The old app only lets the owner's own verified
-- email claim an email-bound draft and doesn't know about ownership_method,
-- so a claim it makes is an email match. Backfill any such claim already
-- made, and fill it in for claims made before the new app is live.
update public.vendor_listing_drafts
set ownership_method = 'email_match', ownership_verified_at = claimed_at
where origin = 'assisted' and claimed_at is not null and ownership_method is null and email is not null;

create or replace function public.vendor_listing_drafts_legacy_claim()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.origin = 'assisted' and new.claimed_at is not null and old.claimed_at is null
     and new.ownership_method is null and new.email is not null then
    new.ownership_method := 'email_match';
    new.ownership_verified_at := new.claimed_at;
  end if;
  return new;
end;
$$;
revoke all on function public.vendor_listing_drafts_legacy_claim() from public, anon, authenticated;
drop trigger if exists trg_vendor_listing_drafts_legacy_claim on public.vendor_listing_drafts;
create trigger trg_vendor_listing_drafts_legacy_claim
  before update of claimed_at on public.vendor_listing_drafts
  for each row execute function public.vendor_listing_drafts_legacy_claim();

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_claim_ownership;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_claim_ownership check (
  origin <> 'assisted' or claimed_at is null or (
    ownership_method is not null
    and (ownership_method <> 'channel_code' or ownership_code is not null)
    and (ownership_method <> 'email_match' or ownership_verified_at is not null)
  )
);
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_verified_xor_rejected;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_verified_xor_rejected
  check (ownership_verified_at is null or ownership_rejected_at is null);

create index if not exists vendor_listing_drafts_prospect_idx on public.vendor_listing_drafts (prospect_id) where prospect_id is not null;
create index if not exists vendor_listing_drafts_provider_idx on public.vendor_listing_drafts (provider_id) where provider_id is not null;
create index if not exists vendor_listing_drafts_ownership_pending_idx on public.vendor_listing_drafts (claimed_at)
  where origin = 'assisted' and claimed_at is not null and ownership_verified_at is null and ownership_rejected_at is null;

-- 3 ---------------------------------------------------------------------------
create or replace function public.enforce_claim_ownership_on_approval()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  -- Inserts too: a listing created already approved is checked the same way.
  -- Also re-checked when an approved listing changes owner.
  if new.status = 'approved'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved' or old.owner_user_id is distinct from new.owner_user_id)
     and exists (
       select 1 from public.vendor_listing_drafts d
       where d.origin = 'assisted' and d.claimed_at is not null and d.ownership_verified_at is null
         -- By claimant too, in case the draft was never linked to the listing.
         -- (This blocks approving ANY listing of an account holding an
         -- unverified or rejected claim, which is intended: one listing per
         -- account, and a rejected claimant shouldn't go live.)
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

-- 4 ---------------------------------------------------------------------------
create table if not exists public.vendor_listing_draft_events (
  id bigserial primary key,
  -- Kept when an expired draft is purged, so the history survives.
  draft_id uuid references public.vendor_listing_drafts (id) on delete set null,
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in (
    'prepared', 'edited', 'link_issued', 'link_revoked', 'link_opened',
    'claimed', 'claim_released', 'ownership_verified', 'ownership_rejected', 'removal_requested'
  )),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists vendor_listing_draft_events_draft_idx on public.vendor_listing_draft_events (draft_id, created_at desc);

alter table public.vendor_listing_draft_events enable row level security;
revoke all on public.vendor_listing_draft_events from public, anon, authenticated;
revoke all on sequence public.vendor_listing_draft_events_id_seq from public, anon, authenticated;
