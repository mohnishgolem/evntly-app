-- Rollback for 20261218090000_customer_post_attribution.
--
-- Drops the customer post tags (page_views.campaign, funnel_events.user_id,
-- quote_requests.source / campaign) and the customer funnel events. Roll the
-- app back first (or it keeps sending the columns: page views and quote
-- requests retry without them, customer funnel events fail to record).
-- Quote requests and page views themselves are kept.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'evntly_agent_ro') then
    revoke select (campaign, user_id) on public.page_views from evntly_agent_ro;
    revoke select (user_id) on public.funnel_events from evntly_agent_ro;
    revoke select (source, campaign) on public.quote_requests from evntly_agent_ro;
  end if;
end
$$;

drop trigger if exists trg_quote_requests_customer_tag_locked on public.quote_requests;
drop function if exists public.lock_quote_customer_tag();
revoke insert (source, campaign) on public.quote_requests from authenticated;
alter table public.quote_requests drop constraint if exists quote_requests_campaign_check;
alter table public.quote_requests drop constraint if exists quote_requests_source_check;
alter table public.quote_requests drop column if exists campaign;
alter table public.quote_requests drop column if exists source;

delete from public.funnel_events where event in ('customer_account_created', 'customer_email_confirmed');
drop index if exists public.funnel_events_user_id_idx;
alter table public.funnel_events drop column if exists user_id;
alter table public.funnel_events drop constraint if exists funnel_events_event_check;
alter table public.funnel_events add constraint funnel_events_event_check check (
  event = any (array[
    'claim_click', 'signup_view', 'signup_attempt', 'signup_error',
    'account_created', 'email_confirmed', 'listing_started', 'listing_submitted',
    'vendor_cta', 'calculator_used', 'builder_started', 'builder_step',
    'builder_preview', 'suggestion_used', 'draft_saved', 'draft_link_sent',
    'draft_resumed', 'save_clicked', 'claim_link_opened', 'listing_created',
    'assisted_requested',
    'claim_started', 'auth_completed', 'ownership_verified', 'listing_published', 'profile_enhanced',
    'claim_reviewed', 'code_requested', 'code_failed', 'claim_saved', 'finish_later',
    'abn_added', 'photo_added', 'photo_failed', 'claim_declined'
  ]::text[])
);

alter table public.page_views drop constraint if exists page_views_campaign_check;
alter table public.page_views drop column if exists campaign;
