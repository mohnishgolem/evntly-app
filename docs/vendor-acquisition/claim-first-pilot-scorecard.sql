-- Claim-first PILOT scorecard (5-10 vendors). READ-ONLY.
-- Cohort: invitations ticked "Claim-first pilot" in Admin -> Vendor drafts
-- (campaign = 'claim-first-pilot'), made by a real staff account, not test.
-- Run with the production read-only connection once the pilot starts; on
-- staging to check the query. One row of numbers; see claim-first-redesign.md
-- section 13 for the targets and what to do with them.

with test_users as (
  select u.id from auth.users u
  where lower(u.email) ~ '@(example\.(com|net|org)|[^@]+\.(test|invalid|example|localhost)|evntlyapp\.com)$'
     or lower(split_part(u.email, '@', 1)) ~ '\+(qa|test)'
),
pilot as (
  select d.*
  from public.vendor_listing_drafts d
  left join auth.users staff on staff.id = d.created_by
  where d.campaign = 'claim-first-pilot'
    and d.origin = 'assisted'
    and coalesce(staff.email, '') not like '%@example.test'
    and (d.claimed_by is null or d.claimed_by not in (select id from test_users))
),
p as (
  select d.*,
         sp.status as listing_status,
         ba.submitted_at,
         (select count(*) from public.listing_setup_requests r where r.provider_id = d.provider_id) as setup_requests,
         (select count(*) from public.vendor_listing_draft_events e where e.draft_id = d.id and e.action = 'link_requested') as new_link_requests,
         (select count(*) from public.vendor_listing_draft_events e where e.draft_id = d.id and e.action in ('code_sent', 'code_replaced')) as manual_codes
  from pilot d
  left join public.service_providers sp on sp.id = d.provider_id
  left join public.beta_applications ba on ba.provider_id = d.provider_id
),
window_ as (select min(created_at) as since from pilot)
select
  count(*)                                                                     as invited,
  -- interest -> email: of the owners who said yes, how many gave us an email
  count(*) filter (where email_source = 'owner_provided')                      as gave_email,
  round(100.0 * count(*) filter (where email_source = 'owner_provided') / nullif(count(*), 0)) as pct_interest_to_email,
  -- email -> claim
  count(*) filter (where claimed_at is not null)                               as claimed,
  round(100.0 * count(*) filter (where claimed_at is not null and email_source = 'owner_provided')
        / nullif(count(*) filter (where email_source = 'owner_provided'), 0))  as pct_email_to_claim,
  count(*) filter (where ownership_verified_at is not null)                    as ownership_verified,
  -- claim -> submission -> publication
  count(*) filter (where listing_status in ('pending_review', 'approved'))     as submitted,
  round(100.0 * count(*) filter (where listing_status in ('pending_review', 'approved'))
        / nullif(count(*) filter (where claimed_at is not null), 0))           as pct_claim_to_submit,
  count(*) filter (where listing_status = 'approved')                          as published,
  round(100.0 * count(*) filter (where listing_status = 'approved')
        / nullif(count(*) filter (where listing_status in ('pending_review', 'approved')), 0)) as pct_submit_to_publish,
  -- median completion time: link opened -> submitted (hours)
  round((percentile_cont(0.5) within group (order by extract(epoch from (submitted_at - claim_opened_at)))
         filter (where submitted_at is not null and claim_opened_at is not null) / 3600.0)::numeric, 1) as median_hours_open_to_submit,
  -- staff intervention: fallback codes we had to send, done-for-you requests, new-link requests
  count(*) filter (where ownership_method in ('channel_code', 'email_review'))  as needed_manual_ownership,
  sum(manual_codes)::int                                                       as manual_codes_sent,
  count(*) filter (where setup_requests > 0)                                   as asked_us_to_set_up,
  count(*) filter (where new_link_requests > 0)                                as asked_for_new_link,
  -- technical failures since the pilot began (all claim-first visitors; events are anonymous)
  (select count(*) from public.funnel_events f, window_ w where f.created_at >= w.since and f.event = 'code_failed')  as code_failures,
  (select count(*) from public.funnel_events f, window_ w where f.created_at >= w.since and f.event = 'photo_failed') as photo_failures,
  (select count(*) from public.funnel_events f, window_ w where f.created_at >= w.since and f.event = 'claim_declined') as declined
from p;
