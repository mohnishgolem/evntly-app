-- Rollback for 20261202090000_vendor_draft_pending_owner.
-- Drafts go back to being linked by browser cookie (or verified email) only.
-- Any pending owner links and claim-link records are dropped with the columns.

drop index if exists public.vendor_listing_drafts_pending_user_idx;
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_pending_self_only;
alter table public.vendor_listing_drafts
  drop column if exists claim_link_at,
  drop column if exists claim_link_by,
  drop column if exists pending_at,
  drop column if exists pending_user_id;
