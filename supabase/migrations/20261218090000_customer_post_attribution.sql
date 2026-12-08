-- Per-post attribution for CUSTOMER traffic (organic Facebook group posts:
-- /plan?src=facebook_group&utm_content=c1). Lets Sai see, per post tag:
-- visits -> customer accounts -> quote requests -> bookings.
--
-- NOT APPLIED. Sai applies it (staging first) after QA/security review.
-- Additive only: new nullable columns, two new funnel event names, one
-- write-once trigger, column grants. Vendor/founding attribution and
-- quote_requests.share_source are unchanged.
--
-- The tag comes from one first-party cookie (evntly_cust_src, 30 days, first
-- touch wins, never set under Do Not Track / GPC) holding only a source name
-- and a short post tag. Nothing personal is added.
--
-- 1. page_views.campaign: the post tag of a customer page view (home,
--    explore, plan, vendor). page_views.source already accepts the founding
--    source list (facebook_group, ...), so its check is unchanged.
-- 2. funnel_events: events 'customer_account_created' and
--    'customer_email_confirmed'; nullable user_id (customer steps only, so
--    test/internal accounts can be left out of the per-post report; vendor
--    steps stay anonymous). Deleted accounts null it (on delete set null).
-- 3. quote_requests.source / campaign: the customer's post tag, set by the
--    customer's own insert (column-level INSERT grant, as share_source) and
--    write-once afterwards (lock_quote_customer_tag), like share_source.
--    Separate columns rather than widening share_source: share_source means
--    "a vendor's own Share profile / quote link" (admin_share_funnel, the
--    write-once lock and guard_quote_requests_insert's quote_link rule all
--    depend on that meaning), and a request can carry both: a customer from
--    a Facebook post who then opened a vendor's shared profile.
--    guard_quote_requests_insert is NOT changed: its protections stand, and
--    a client-supplied tag is attribution only (checked against the same
--    source list and tag format as funnel_events).
-- 4. Bookings need no column: quote_requests.booking_id -> bookings.id.
-- 5. evntly_agent_ro (read-only agent role, created outside these
--    migrations) may read the new columns plus page_views.user_id, for
--    .claude/skills/evntly-acquisition-truth/sql/customer_post_funnel.sql.
--    No-op where the role doesn't exist (local, CI).
--
-- Rollback: supabase/rollbacks/20261218090000_customer_post_attribution.down.sql

-- 1 ---------------------------------------------------------------------------
alter table public.page_views add column if not exists campaign text;
alter table public.page_views drop constraint if exists page_views_campaign_check;
alter table public.page_views add constraint page_views_campaign_check
  check (campaign is null or campaign ~ '^[a-z0-9][a-z0-9_-]{0,39}$');

-- 2 ---------------------------------------------------------------------------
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

alter table public.funnel_events add column if not exists user_id uuid references auth.users (id) on delete set null;
-- Only customer steps carry it; the index also serves the FK on account deletion.
create index if not exists funnel_events_user_id_idx on public.funnel_events (user_id) where user_id is not null;

-- 3 ---------------------------------------------------------------------------
alter table public.quote_requests add column if not exists source text;
alter table public.quote_requests add column if not exists campaign text;
alter table public.quote_requests drop constraint if exists quote_requests_source_check;
alter table public.quote_requests add constraint quote_requests_source_check
  check (source is null or source in ('instagram_bio', 'instagram_story', 'instagram_dm', 'waitlist_email', 'direct_outreach', 'meta_ads', 'referral', 'direct',
    'facebook_group', 'facebook_dm', 'email_outreach'));
alter table public.quote_requests drop constraint if exists quote_requests_campaign_check;
alter table public.quote_requests add constraint quote_requests_campaign_check
  check (campaign is null or (source is not null and campaign ~ '^[a-z0-9][a-z0-9_-]{0,39}$'));

grant insert (source, campaign) on public.quote_requests to authenticated;

-- Same rule as lock_quote_share_source (20261125090000): authenticated users
-- hold table-level UPDATE on quote_requests on production, so without this a
-- customer could rewrite their request's tag later.
create or replace function public.lock_quote_customer_tag()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.source is distinct from old.source or new.campaign is distinct from old.campaign)
     and not public.is_privileged_writer() then
    raise exception 'source and campaign cannot be changed after a quote request is sent';
  end if;
  return new;
end;
$$;
revoke all on function public.lock_quote_customer_tag() from public, anon, authenticated;

drop trigger if exists trg_quote_requests_customer_tag_locked on public.quote_requests;
create trigger trg_quote_requests_customer_tag_locked
  before update of source, campaign on public.quote_requests
  for each row execute function public.lock_quote_customer_tag();

-- 5 ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'evntly_agent_ro') then
    grant select (campaign, user_id) on public.page_views to evntly_agent_ro;
    grant select (user_id) on public.funnel_events to evntly_agent_ro;
    grant select (source, campaign) on public.quote_requests to evntly_agent_ro;
  end if;
end
$$;
