-- Rollback for 20261214090000_draft_first_invites.
-- Unclaimed draft-first invites are cancelled first (their links stop working
-- and the old purge deletes them 30 days after expiry). Claimed ones stay:
-- their permission_note still says they were draft-first invites.
-- The release_readiness() entry is left in place; it reads false once the
-- column is gone, and only an app that requires it (this release) checks it.

update public.vendor_listing_drafts
set revoked_at = now(), updated_at = now()
where prepared_basis = 'draft_first_invite' and claimed_at is null and revoked_at is null;

drop function if exists public.prepare_draft_first_invite(text, jsonb, uuid, uuid, text, text, timestamptz);
drop function if exists public.decline_draft_first_invite(text, text);

create or replace function public.purge_expired_vendor_listing_drafts()
returns void
language sql
security definer
set search_path to ''
as $$
  delete from public.vendor_listing_drafts
  where claimed_at is null and expires_at < now() - interval '30 days';
$$;
revoke all on function public.purge_expired_vendor_listing_drafts() from public, anon, authenticated;

drop trigger if exists trg_vendor_listing_drafts_basis_guard on public.vendor_listing_drafts;
drop function if exists public.vendor_listing_drafts_basis_guard();

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_draft_first_basis;
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_contact_basis_url_check;
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_prepared_basis_check;
alter table public.vendor_listing_drafts
  drop column if exists contact_basis_url,
  drop column if exists prepared_basis;
