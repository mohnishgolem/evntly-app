-- Rollback for 20261202100000_claim_funnel_events.
-- Removes the two triggers and the claim-funnel events they and the app
-- recorded, then restores the 20261130090000 event list.
drop trigger if exists service_providers_published_funnel on public.service_providers;
drop function if exists public.record_listing_published();
drop trigger if exists vendor_listing_drafts_ownership_verified_funnel on public.vendor_listing_drafts;
drop function if exists public.record_draft_ownership_verified();

delete from public.funnel_events
where event in ('claim_started', 'auth_completed', 'ownership_verified', 'listing_published', 'profile_enhanced');
alter table public.funnel_events drop constraint if exists funnel_events_event_check;
alter table public.funnel_events add constraint funnel_events_event_check check (
  event = any (array[
    'claim_click', 'signup_view', 'signup_attempt', 'signup_error',
    'account_created', 'email_confirmed', 'listing_started', 'listing_submitted',
    'vendor_cta', 'calculator_used', 'builder_started', 'builder_step',
    'builder_preview', 'suggestion_used', 'draft_saved', 'draft_link_sent',
    'draft_resumed', 'save_clicked', 'claim_link_opened', 'listing_created',
    'assisted_requested'
  ]::text[])
);
