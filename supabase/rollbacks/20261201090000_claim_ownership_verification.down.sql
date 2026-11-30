-- Rollback for 20261201090000_claim_ownership_verification.
-- Unclaimed drafts prepared without an email are DELETED (the old constraint
-- needs an email), so their links stop working; claimed ones get a
-- placeholder email so the old constraint holds. Listings already created
-- from them are untouched ordinary service_providers rows; check their
-- ownership by hand before approving any (the gate goes away). Find them first:
--   select provider_id, claimed_by from public.vendor_listing_drafts
--   where origin = 'assisted' and claimed_at is not null and ownership_verified_at is null;
drop trigger if exists trg_service_providers_claim_ownership_gate on public.service_providers;
drop function if exists public.enforce_claim_ownership_on_approval();
drop trigger if exists trg_vendor_listing_drafts_legacy_claim on public.vendor_listing_drafts;
drop function if exists public.vendor_listing_drafts_legacy_claim();
drop table if exists public.vendor_listing_draft_events;

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_claim_ownership;
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_verified_xor_rejected;
drop index if exists public.vendor_listing_drafts_prospect_idx;
drop index if exists public.vendor_listing_drafts_provider_idx;
drop index if exists public.vendor_listing_drafts_ownership_pending_idx;

delete from public.vendor_listing_drafts where origin = 'assisted' and email is null and claimed_at is null;
update public.vendor_listing_drafts set email = 'unknown-owner@invalid.evntlyapp.com'
  where origin = 'assisted' and email is null;

alter table public.vendor_listing_drafts
  drop column if exists prospect_id,
  drop column if exists ownership_method,
  drop column if exists ownership_code,
  drop column if exists ownership_verified_at,
  drop column if exists ownership_verified_by,
  drop column if exists ownership_note,
  drop column if exists ownership_rejected_at;

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_assisted_permission;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_assisted_permission check (
  origin <> 'assisted'
  or (permission_note is not null and permission_at is not null and email is not null and created_by is not null)
);
