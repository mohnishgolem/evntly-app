-- Pilot measurement (approved by Sai 2 Dec 2026). Four more audit events on
-- prepared claim links, so the pilot can tell apart:
--   link_previewed  a chat app / crawler fetched the page for a preview
--   link_viewed     a person's browser loaded the claim page
--   link_copied     an admin copied the link (NOT the same as sent)
--   link_sent       an admin confirmed it was sent ("Mark sent")
-- The existing link_opened stays "pressed the claim button".
-- Additive only; the app tolerates the old constraint (the audit insert is
-- logged and skipped), so this can be applied before or after the deploy.
-- Rollback: supabase/rollbacks/20261210090000_draft_link_events.down.sql

alter table public.vendor_listing_draft_events drop constraint if exists vendor_listing_draft_events_action_check;
alter table public.vendor_listing_draft_events add constraint vendor_listing_draft_events_action_check check (action in (
    'prepared', 'edited', 'link_issued', 'link_revoked', 'link_opened', 'claimed', 'claim_resumed',
    'claim_released', 'listing_linked', 'code_sent', 'code_failed', 'code_replaced', 'ownership_verified', 'ownership_rejected', 'removal_requested', 'link_requested',
    'link_viewed', 'link_previewed', 'link_copied', 'link_sent'
));

create index if not exists vendor_listing_draft_events_draft_action_idx
  on public.vendor_listing_draft_events (draft_id, action, created_at desc);
