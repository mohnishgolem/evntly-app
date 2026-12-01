-- Claim-first conversion review. READ-ONLY. Run on production with the
-- read-only connection (or on staging to check the queries).
-- Synthetic and internal accounts: the canonical block shared with
-- vendor_kpis.sql (pinned by tests/unit/reporting-sql.test.ts), plus drafts
-- made by the QA staff account.

with
-- BEGIN canonical test accounts (keep identical in every current query)
test_accounts as (
  select u.id::text as user_id
  from public.users u
  join auth.users au on au.id::text = u.id::text
  where u.role = 'admin'
     or split_part(lower(u.email), '@', 2) = 'evntlyapp.com'
     or split_part(lower(u.email), '@', 2) ~ '^example\.(com|net|org)$'
     or split_part(lower(u.email), '@', 2) ~ '\.(test|invalid|example|localhost)$'
     or split_part(lower(u.email), '@', 1) ~ '\+(qa|test)'
     or coalesce(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name', '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
     or u.id::text in ('75ff584a-0dc5-41cc-b69e-566f4bd731fa') -- "saim", internal test vendor
     or exists (select 1 from public.beta_applications ba where ba.user_id::text = u.id::text and coalesce(ba.campaign, '') ilike 'qa%')
),
test_listings as (
  select sp.id::text as provider_id
  from public.service_providers sp
  where coalesce(sp.is_demo, false)
     or coalesce(sp.name, '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
     or sp.owner_user_id::text in (select user_id from test_accounts)
),
-- END canonical test accounts
drafts as (
  select d.*,
         (d.email_source = 'owner_provided') as email_given
  from public.vendor_listing_drafts d
  left join auth.users staff on staff.id = d.created_by
  where d.origin = 'assisted'
    and coalesce(staff.email, '') not like '%@example.test'
    and (d.claimed_by is null or d.claimed_by::text not in (select user_id from test_accounts))
    and d.created_at >= now() - interval '60 days'
),
listing as (
  select d.id as draft_id, sp.status, ba.submitted_at,
         (select min(e.created_at) from public.vendor_listing_draft_events e where e.draft_id = d.id and e.action = 'listing_linked') as saved_at
  from drafts d
  left join public.service_providers sp on sp.id = d.provider_id
  left join public.beta_applications ba on ba.provider_id = d.provider_id
)

-- 1. Stage by stage, split by whether we asked for (and got) the owner's email.
select d.email_given,
       count(*)                                                     as prepared,
       count(*) filter (where d.claim_opened_at is not null)        as link_opened,
       count(*) filter (where d.claimed_at is not null)             as claimed,
       count(*) filter (where d.ownership_verified_at is not null)  as ownership_verified,
       count(*) filter (where l.status in ('pending_review', 'approved')) as submitted,
       count(*) filter (where l.status = 'approved')                as published,
       -- 2. Time to claim (link opened -> saved) and time to submit (saved -> submitted), medians.
       percentile_cont(0.5) within group (order by extract(epoch from (coalesce(l.saved_at, d.claimed_at) - d.claim_opened_at)))
         filter (where d.claim_opened_at is not null and d.claimed_at is not null) / 60.0 as median_minutes_to_claim,
       percentile_cont(0.5) within group (order by extract(epoch from (l.submitted_at - coalesce(l.saved_at, d.claimed_at))))
         filter (where l.submitted_at is not null and d.claimed_at is not null) / 3600.0 as median_hours_to_submit
from drafts d left join listing l on l.draft_id = d.id
group by d.email_given
order by d.email_given desc nulls last;

-- 3. Does the email question cost us vendors? Prospects who said yes (interested)
--    and how many got a draft, with or without an owner-given email.
-- select p.stage, count(*) as prospects,
--        count(d.id) as drafts, count(d.id) filter (where d.email_source = 'owner_provided') as with_email
-- from public.vendor_prospects p left join public.vendor_listing_drafts d on d.prospect_id = p.id
-- where p.stage = 'interested' and not p.do_not_contact group by p.stage;

-- 4. Where claim-first visitors drop (anonymous steps, last 30 days).
-- select event, count(*) from public.funnel_events
-- where created_at >= now() - interval '30 days'
--   and event in ('claim_reviewed','claim_started','code_requested','code_failed','claim_saved',
--                 'finish_later','abn_added','photo_added','photo_failed','listing_submitted','listing_published','claim_declined')
-- group by event order by 2 desc;
