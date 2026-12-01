-- Claim-first conversion review. READ-ONLY. Run on production with the
-- read-only connection (or on staging to check the queries).
-- Synthetic and internal accounts are excluded the same way as
-- src/lib/acquisition/test-accounts.ts (reserved test domains, evntlyapp.com,
-- +qa/+test aliases) and drafts made by the QA staff account.

with test_users as (
  select u.id from auth.users u
  where lower(u.email) ~ '@(example\.(com|net|org)|[^@]+\.(test|invalid|example|localhost)|evntlyapp\.com)$'
     or lower(split_part(u.email, '@', 1)) ~ '\+(qa|test)'
),
drafts as (
  select d.*,
         (d.email_source = 'owner_provided') as email_given
  from public.vendor_listing_drafts d
  left join auth.users staff on staff.id = d.created_by
  where d.origin = 'assisted'
    and coalesce(staff.email, '') not like '%@example.test'
    and (d.claimed_by is null or d.claimed_by not in (select id from test_users))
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
