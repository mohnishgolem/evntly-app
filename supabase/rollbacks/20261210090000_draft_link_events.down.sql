-- Rollback for 20261210090000_draft_link_events.sql. Deletes the four pilot
-- event kinds (measurement only, no business state), then restores the
-- previous constraint (20261208090000_claim_first).
delete from public.vendor_listing_draft_events where action in ('link_viewed', 'link_previewed', 'link_copied', 'link_sent');
drop index if exists public.vendor_listing_draft_events_draft_action_idx;
alter table public.vendor_listing_draft_events drop constraint if exists vendor_listing_draft_events_action_check;
alter table public.vendor_listing_draft_events add constraint vendor_listing_draft_events_action_check check (action in (
    'prepared', 'edited', 'link_issued', 'link_revoked', 'link_opened', 'claimed', 'claim_resumed',
    'claim_released', 'listing_linked', 'code_sent', 'code_failed', 'code_replaced', 'ownership_verified', 'ownership_rejected', 'removal_requested', 'link_requested'
));
