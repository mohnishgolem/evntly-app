-- Rollback of 20261224090000_landing_variant_seen.sql: drop 'landing_seen'.
-- Removes any recorded landing_seen rows first, or the narrower check fails.
delete from public.funnel_events where event = 'landing_seen';
alter table public.funnel_events drop constraint if exists funnel_events_event_check;
alter table public.funnel_events add constraint funnel_events_event_check check (
  event = any (array[
    'claim_click', 'signup_view', 'signup_attempt', 'signup_error',
    'account_created', 'email_confirmed', 'listing_started', 'listing_submitted',
    -- vendor journey (20261130090000)
    'vendor_cta', 'calculator_used', 'builder_started', 'builder_step',
    'builder_preview', 'suggestion_used', 'draft_saved', 'draft_link_sent',
    'draft_resumed', 'save_clicked', 'claim_link_opened', 'listing_created',
    'assisted_requested',
    -- claim funnel (20261202100000)
    'claim_started', 'auth_completed', 'ownership_verified', 'listing_published', 'profile_enhanced',
    -- claim-first (20261208090000)
    'claim_reviewed', 'code_requested', 'code_failed', 'claim_saved', 'finish_later',
    'abn_added', 'photo_added', 'photo_failed', 'claim_declined',
    -- customer accounts per post (20261218090000)
    'customer_account_created', 'customer_email_confirmed'
  ]::text[])
);
