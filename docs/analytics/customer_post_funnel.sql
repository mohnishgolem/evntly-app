-- Evntly: CUSTOMER funnel per post tag, last 30 days.
-- Read-only. Runs as evntly_agent_ro (mcp__evntly-ro-db__execute_sql or
-- .claude/bin/ro-sql) once migration 20261218090000_customer_post_attribution
-- is applied (it adds the columns and the role's column grants).
-- Also copied to: .claude/skills/evntly-acquisition-truth/sql/customer_post_funnel.sql
--
-- A post's link: https://evntlyapp.com/plan?src=facebook_group&utm_content=c1
-- (also /, /explore, /vendor/<id>). The first tagged post a browser arrives
-- from is kept in the evntly_cust_src cookie (30 days, first touch wins).
--
-- One row per source + campaign (post tag):
--   visitors          distinct browsers with a customer page view (home,
--                     explore, plan, vendor) tagged with it. A page view is
--                     tagged by its own link, else by the browser's first post.
--   accounts          distinct customer accounts created (funnel_events
--                     customer_account_created; email, Google or Apple)
--   confirmed         of those, distinct accounts with a confirmed email
--   quote_requests    quote requests sent (vendor quote links excluded: the
--                     vendor sent those) / distinct customers who sent one
--   bookings          those requests that became a booking
--                     (quote_requests.booking_id -> bookings.id), not cancelled
--   paid_or_done      bookings confirmed or completed
-- source/campaign '(untagged)' / '(none)' = no post tag (organic/direct).
-- Requests and bookings are counted by when the REQUEST was made (last 30
-- days), so a booking shows against the post that led to its request.
--
-- Test / internal accounts are excluded the way verified_vendors.sql does
-- (admin role, evntlyapp.com / example / .test emails, +qa/+test aliases,
-- QA/TEST in the name, demo or QA/TEST listings, the known internal id),
-- plus every browser any of them used (as admin_share_funnel does).
-- No emails or names are output.

with since as (select now() - interval '30 days' as t),
tests as (
  select u.id::text as id
  from public.users u
  left join agent_read.auth_users au on au.id::text = u.id::text
  where u.role = 'admin'
     or split_part(lower(u.email), '@', 2) = 'evntlyapp.com'
     or split_part(lower(u.email), '@', 2) ~ '^example\.(com|net|org)$'
     or split_part(lower(u.email), '@', 2) ~ '\.(test|invalid|example|localhost)$'
     or split_part(lower(u.email), '@', 1) ~ '\+(qa|test)'
     or coalesce(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name', '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
     or u.id::text in ('75ff584a-0dc5-41cc-b69e-566f4bd731fa') -- "saim", internal test vendor
  union
  select sp.owner_user_id::text
  from public.service_providers sp
  where sp.owner_user_id is not null
    and (coalesce(sp.is_demo, false) or coalesce(sp.name, '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)')
),
test_browsers as (
  select distinct v.visitor_id from public.page_views v
  where v.visitor_id is not null and v.user_id::text in (select id from tests)
),
visits as (
  select coalesce(v.source, '(untagged)') as source, coalesce(v.campaign, '(none)') as campaign,
         count(distinct v.visitor_id) as visitors
  from public.page_views v, since
  where v.created_at >= since.t
    and v.kind in ('home', 'explore', 'plan', 'vendor')
    -- share_* / quote_link are a vendor's own links, not customer posts
    and (v.source is null or v.source not in ('share_story', 'share_link', 'share_qr', 'quote_link'))
    and (v.user_id is null or v.user_id::text not in (select id from tests))
    and v.visitor_id not in (select visitor_id from test_browsers)
  group by 1, 2
),
account_events as (
  select coalesce(e.source, '(untagged)') as source, coalesce(e.campaign, '(none)') as campaign, e.event, e.user_id
  from public.funnel_events e, since
  where e.created_at >= since.t
    and e.event in ('customer_account_created', 'customer_email_confirmed')
    and e.user_id is not null
    and e.user_id::text not in (select id from tests)
),
accounts as (
  select a.source, a.campaign,
         count(distinct a.user_id) filter (where a.event = 'customer_account_created') as accounts,
         -- confirmed accounts, credited to the post their account was created from
         count(distinct a.user_id) filter (
           where a.event = 'customer_account_created'
             and exists (select 1 from account_events c where c.user_id = a.user_id and c.event = 'customer_email_confirmed')
         ) as confirmed
  from account_events a
  group by 1, 2
),
quotes as (
  select coalesce(q.source, '(untagged)') as source, coalesce(q.campaign, '(none)') as campaign,
         count(*) as quote_requests,
         count(distinct q.client_user_id) as customers_requesting,
         count(b.id) filter (where b.status <> 'cancelled') as bookings,
         count(b.id) filter (where b.status in ('confirmed', 'completed')) as paid_or_done
  from public.quote_requests q
  cross join since
  left join public.bookings b on b.id::text = q.booking_id::text
  where q.created_at >= since.t
    and q.origin is distinct from 'vendor_link'
    and (q.client_user_id is null or q.client_user_id::text not in (select id from tests))
  group by 1, 2
)
select coalesce(v.source, a.source, q.source)       as source,
       coalesce(v.campaign, a.campaign, q.campaign) as campaign,
       coalesce(v.visitors, 0)                      as visitors,
       coalesce(a.accounts, 0)                      as accounts,
       coalesce(a.confirmed, 0)                     as confirmed,
       coalesce(q.quote_requests, 0)                as quote_requests,
       coalesce(q.customers_requesting, 0)          as customers_requesting,
       coalesce(q.bookings, 0)                      as bookings,
       coalesce(q.paid_or_done, 0)                  as paid_or_done
from visits v
full join accounts a on a.source = v.source and a.campaign = v.campaign
full join quotes q on q.source = coalesce(v.source, a.source) and q.campaign = coalesce(v.campaign, a.campaign)
order by (coalesce(v.source, a.source, q.source) = '(untagged)'), visitors desc, source, campaign;
