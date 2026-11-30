-- Pilot daily report: READ-ONLY (SELECT only). Paste into the Supabase SQL
-- editor once a day. Needs migration 20261204090000 (the recovery queue);
-- the funnel totals at the end also use B1's 20261202090000 events when present.
--
-- One row per business in the pilot (vendor_recovery_queue.pilot = 'pilot-1'),
-- with every timestamp we hold, elapsed times, an ESTIMATE of the vendor's
-- active time, the stage reached, and what Sai recorded ("what stopped you?").
--
-- What the times mean:
--   * elapsed: wall-clock time between two recorded moments;
--   * active (estimate): the vendor's recorded moments (link opened, account
--     created, listing saved, ownership verified, each photo, each package,
--     submitted) grouped into sessions with no gap over 30 minutes; each
--     session counts its span plus 2 minutes. It can't see reading time,
--     time spent in Instagram/Messenger, or a visit that saved nothing.
--   * Sai's time is what he types in the queue ("Your minutes").

with pilot as (
  select q.id as queue_id, q.priority, q.permission_class as cls, q.business_name, q.prospect_id,
         q.message_sent_at, q.follow_up_sent_at, q.stop_stage, q.stop_reason, q.sai_minutes_spent
  from public.vendor_recovery_queue q
  where q.pilot = 'pilot-1'
),
d as (
  -- The latest prepared draft for each pilot business (assisted drafts carry the prospect id).
  select distinct on (p.queue_id) p.queue_id, dr.id as draft_id, dr.created_at as prepared_at, dr.link_sent_at,
         dr.claim_opened_at, dr.claimed_at, dr.claimed_by, dr.provider_id, dr.ownership_method, dr.ownership_verified_at, dr.revoked_at
  from pilot p
  join public.vendor_listing_drafts dr on dr.prospect_id = p.prospect_id and dr.origin = 'assisted'
  order by p.queue_id, dr.created_at desc
),
sp as (
  select d.queue_id, s.id as provider_id, s.status, s.created_at as listing_created_at
  from d join public.service_providers s on s.id::text = d.provider_id::text
),
acct as (
  select d.queue_id, u.created_at as account_created_at
  from d join auth.users u on u.id = d.claimed_by
),
photos as (
  select sp.queue_id, count(pi.provider_id)::int as n, min(pi.created_at) as first_at, max(pi.created_at) as last_at
  from sp left join public.portfolio_items pi on pi.provider_id::text = sp.provider_id::text
  group by sp.queue_id
),
pk as (
  select sp.queue_id, count(vp.provider_id)::int as n, min(vp.created_at) as first_at
  from sp left join public.vendor_packages vp on vp.provider_id::text = sp.provider_id::text and vp.active
  group by sp.queue_id
),
st as (
  -- Listing status changes are audit-logged (draft → pending_review → approved).
  select sp.queue_id,
         min(a.created_at) filter (where a.new_value ->> 'status' = 'pending_review') as submitted_at,
         min(a.created_at) filter (where a.new_value ->> 'status' = 'approved') as approved_at
  from sp join public.admin_audit_log a
    on a.target_table = 'service_providers' and a.action = 'listing_status' and a.target_id::text = sp.provider_id::text
  group by sp.queue_id
),
moments as (
  -- Every vendor-side moment we can see, for the active-time estimate.
  select d.queue_id, t
  from d
  left join acct using (queue_id)
  left join st using (queue_id)
  cross join lateral unnest(array[d.claim_opened_at, acct.account_created_at, d.claimed_at, d.ownership_verified_at, st.submitted_at]) as t
  where t is not null
  union all
  select sp.queue_id, pi.created_at from sp join public.portfolio_items pi on pi.provider_id::text = sp.provider_id::text
  union all
  select sp.queue_id, vp.created_at from sp join public.vendor_packages vp on vp.provider_id::text = sp.provider_id::text
),
gaps as (
  select queue_id, t, case when t - lag(t) over (partition by queue_id order by t) > interval '30 minutes' then 1 else 0 end as new_session
  from moments
),
sessions as (
  select queue_id, sum(new_session) over (partition by queue_id order by t rows unbounded preceding) as session, t from gaps
),
active as (
  select queue_id, count(*)::int as sessions, round(sum(extract(epoch from span) / 60 + 2))::int as active_minutes_est
  from (select queue_id, session, max(t) - min(t) as span from sessions group by queue_id, session) s
  group by queue_id
)
select
  p.cls as class,
  p.business_name,
  case
    when st.approved_at is not null then '9 live'
    when st.submitted_at is not null then '8 submitted'
    when coalesce(photos.n, 0) >= 3 and coalesce(pk.n, 0) >= 1 then '7 complete, not submitted'
    when d.ownership_verified_at is not null then '6 verified, adding photos/package'
    when d.claimed_at is not null then '5 saved, ownership not verified'
    when d.claim_opened_at is not null then '4 opened, not saved'
    when d.link_sent_at is not null or (d.draft_id is not null and p.message_sent_at is not null) then '3 link sent, not opened'
    when d.draft_id is not null then '2 link prepared, not sent'
    when p.message_sent_at is not null then '1 messaged, waiting'
    else '0 not started'
  end as stage,
  to_char(p.message_sent_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as messaged,
  to_char(p.follow_up_sent_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as followed_up,
  to_char(d.prepared_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as link_prepared,
  to_char(d.claim_opened_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as opened,
  to_char(d.claimed_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as saved,
  d.ownership_method,
  to_char(d.ownership_verified_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as verified,
  coalesce(photos.n, 0) as photos,
  coalesce(pk.n, 0) as packages,
  to_char(st.submitted_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as submitted,
  to_char(st.approved_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as approved,
  -- Elapsed (hours, wall clock)
  round(extract(epoch from d.claim_opened_at - coalesce(d.link_sent_at, p.message_sent_at)) / 3600, 1) as h_send_to_open,
  round(extract(epoch from d.claimed_at - d.claim_opened_at) / 3600, 1) as h_open_to_saved,
  round(extract(epoch from d.ownership_verified_at - d.claimed_at) / 3600, 1) as h_saved_to_verified,
  round(extract(epoch from st.submitted_at - d.claimed_at) / 3600, 1) as h_saved_to_submitted,
  round(extract(epoch from st.approved_at - st.submitted_at) / 3600, 1) as h_review,
  round(extract(epoch from st.approved_at - coalesce(d.link_sent_at, p.message_sent_at)) / 3600, 1) as h_send_to_live,
  active.sessions as vendor_sessions,
  active.active_minutes_est as vendor_active_min_est,
  p.sai_minutes_spent as sai_min,
  p.stop_stage as stopped_at_recorded,
  p.stop_reason as what_stopped_them
from pilot p
left join d using (queue_id)
left join acct using (queue_id)
left join photos using (queue_id)
left join pk using (queue_id)
left join st using (queue_id)
left join active using (queue_id)
order by p.priority;

-- Funnel totals for the pilot (same day's numbers in one row).
with pilot as (select * from public.vendor_recovery_queue where pilot = 'pilot-1'),
d as (
  select distinct on (p.id) p.id as queue_id, dr.claim_opened_at, dr.claimed_at, dr.ownership_verified_at, dr.provider_id
  from pilot p join public.vendor_listing_drafts dr on dr.prospect_id = p.prospect_id and dr.origin = 'assisted'
  order by p.id, dr.created_at desc
),
s as (select d.queue_id, sp.status from d join public.service_providers sp on sp.id::text = d.provider_id::text)
select
  (select count(*) from pilot) as in_pilot,
  (select count(*) from pilot where message_sent_at is not null) as messaged,
  (select count(*) from d) as links_prepared,
  (select count(*) from d where claim_opened_at is not null) as opened,
  (select count(*) from d where claimed_at is not null) as saved,
  (select count(*) from d where ownership_verified_at is not null) as verified,
  (select count(*) from s where status in ('pending_review', 'approved')) as submitted,
  (select count(*) from s where status = 'approved') as live,
  round(100.0 * (select count(*) from d where claimed_at is not null) / nullif((select count(*) from d), 0), 1) as claim_conversion_pct,
  round(100.0 * (select count(*) from s where status = 'approved') / nullif((select count(*) from d where claimed_at is not null), 0), 1) as completion_pct,
  -- B1's claim-funnel events since the first pilot message (all sources, not only the pilot:
  -- prepared drafts carry no visitor id, so these can't be tied to one business).
  (select count(*) from public.funnel_events f where f.event = 'claim_link_opened' and f.created_at >= (select min(message_sent_at) from pilot)) as ev_claim_link_opened,
  (select count(*) from public.funnel_events f where f.event = 'auth_completed' and f.created_at >= (select min(message_sent_at) from pilot)) as ev_auth_completed,
  (select count(*) from public.funnel_events f where f.event = 'ownership_verified' and f.created_at >= (select min(message_sent_at) from pilot)) as ev_ownership_verified,
  (select count(*) from public.funnel_events f where f.event = 'listing_submitted' and f.created_at >= (select min(message_sent_at) from pilot)) as ev_listing_submitted,
  (select count(*) from public.funnel_events f where f.event = 'listing_published' and f.created_at >= (select min(message_sent_at) from pilot)) as ev_listing_published;
