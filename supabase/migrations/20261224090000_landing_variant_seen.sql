-- /become-a-vendor A/B test: count exactly how many visitors see each version.
--
-- NOT APPLIED. Sai applies it (staging first) after review.
-- Additive only: one new funnel event name, 'landing_seen', whose detail is
-- the version shown ('short' or 'long'). Sent once per browser session from
-- the page itself, so bots and link previews (which never run the page's
-- script, and always get the long page) aren't counted. No new column, no
-- personal data: detail is one of two fixed words.
--
-- Until this is applied, the event is refused by the check below and simply
-- not recorded (recordFunnelEvent ignores insert errors); nothing else changes.
--
-- Rollback: supabase/rollbacks/20261224090000_landing_variant_seen.down.sql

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
    'customer_account_created', 'customer_email_confirmed',
    -- /become-a-vendor A/B exposure (20261224090000)
    'landing_seen'
  ]::text[])
);
