-- Rollback for 20261206090000_quote_profile.
-- Turn LISTING_QUOTE_PROFILE off FIRST. Restores the 3 photos + 1 package
-- rule and the funnels' previous definitions. Quote-priced listings that were
-- complete only through their quote profile are NOT unpublished (the gate
-- only runs when a status changes to approved); find them with:
--   select id, name from public.service_providers sp
--   where status = 'approved' and pricing_model = 'quote'
--     and not exists (select 1 from public.vendor_packages vp where vp.provider_id = sp.id and vp.active);
-- The quote profile columns are dropped (their content is lost).

create or replace function public.listing_completion(p_provider_id text)
returns table (photos integer, packages integer, complete boolean)
language sql
stable
security definer
set search_path to ''
as $$
  select p.n, k.n, (p.n >= 3 and k.n >= 1)
  from (select count(*)::int as n from public.portfolio_items where provider_id = p_provider_id) p,
       (select count(*)::int as n from public.vendor_packages where provider_id = p_provider_id and active) k;
$$;
revoke all on function public.listing_completion(text) from public, anon, authenticated;

create or replace function public.admin_verified_vendor_funnel()
returns table (
  is_test boolean,
  source text,
  accounts integer,
  verified integer,
  listings_created integer,
  approved integer,
  completed integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with vendors as (
    select
      lower(u.email) as email,
      u.created_at,
      au.email_confirmed_at is not null as is_verified,
      sp.id as provider_id,
      sp.status as listing_status,
      coalesce(ba.source, 'unattributed') as source,
      (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
      (select count(*) from public.vendor_packages vp where vp.provider_id = sp.id and vp.active) as packages,
      (
        u.role = 'admin'
        or coalesce(sp.is_demo, false)
        or split_part(lower(u.email), '@', 2) = 'evntlyapp.com'
        or coalesce(ba.campaign, '') ilike 'qa%'
        or coalesce(sp.name, '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
        or split_part(lower(u.email), '@', 1) ~ '\+(qa|test)'
        or coalesce(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name', '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
        or u.id::text in ('75ff584a-0dc5-41cc-b69e-566f4bd731fa') -- "saim", internal test vendor
      ) as is_test
    from public.users u
    join auth.users au on au.id::text = u.id::text
    left join public.service_providers sp on sp.owner_user_id::text = u.id::text
    left join public.beta_applications ba on ba.user_id::text = u.id::text
    where public.is_admin()
      and (u.role = 'vendor' or sp.id is not null or ba.id is not null)
  ),
  one_per_email as (
    select distinct on (is_test, email) *
    from vendors
    order by is_test, email, (listing_status = 'approved') desc nulls last, created_at
  )
  select
    is_test,
    source,
    count(*)::integer,
    count(*) filter (where is_verified)::integer,
    count(*) filter (where provider_id is not null)::integer,
    count(*) filter (where listing_status = 'approved')::integer,
    count(*) filter (where listing_status = 'approved' and photos >= 3 and packages >= 1)::integer
  from one_per_email
  group by is_test, source
  order by is_test, count(*) desc;
$$;
revoke all on function public.admin_verified_vendor_funnel() from public, anon;
grant execute on function public.admin_verified_vendor_funnel() to authenticated;

create or replace function public.admin_vendor_journey_funnel(p_days integer default 30)
returns table (step integer, stage text, people bigint)
language sql
stable
security definer
set search_path to ''
as $$
  with since as (select now() - make_interval(days => least(greatest(p_days, 1), 365)) as t),
  admins as (select u.id::text as id from public.users u where u.role = 'admin'),
  admin_browsers as (
    select distinct v.visitor_id from public.page_views v
    where v.visitor_id is not null and v.user_id::text in (select id from admins)
  ),
  -- Test / internal accounts: same rules as admin_verified_vendor_funnel.
  test_users as (select id from public.internal_test_user_ids() as t(id)),
  views as (
    select distinct v.visitor_id from public.page_views v, since
    where v.kind in ('vendor_landing', 'founding') and v.created_at >= since.t and v.visitor_id is not null
      and v.visitor_id not in (select visitor_id from admin_browsers)
      and (v.user_id is null or v.user_id::text not in (select id from admins))
  ),
  ev as (
    select f.event, f.visitor_id from public.funnel_events f, since
    where f.created_at >= since.t and f.visitor_id is not null
      and f.visitor_id not in (select visitor_id from admin_browsers)
  ),
  drafts as (
    select d.* from public.vendor_listing_drafts d, since
    where d.created_at >= since.t
      and (d.claimed_by is null or d.claimed_by::text not in (select id from test_users))
      -- Drafts started from an admin's browser (our own smoke tests) don't count.
      and (d.visitor_id is null or d.visitor_id not in (select visitor_id from admin_browsers))
  ),
  listings as (
    select sp.id, sp.status,
      (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
      (select count(*) from public.vendor_packages vp where vp.provider_id = sp.id and vp.active) as packages
    from public.service_providers sp
    where sp.id in (select provider_id from drafts where provider_id is not null)
  ),
  -- A genuine enquiry: a quote request from a real customer (not admin,
  -- team, QA or the vendor themselves) to that listing.
  genuine_enquiries as (
    select distinct q.vendor_id
    from public.quote_requests q
    join public.service_providers sp on sp.id = q.vendor_id
    where q.client_user_id is not null
      and q.client_user_id::text not in (select id from test_users)
      and q.client_user_id::text not in (select id from admins)
      and q.client_user_id::text <> coalesce(sp.owner_user_id::text, '')
      and not coalesce(sp.is_demo, false)
  )
  select * from (values
    (1,  'Visited a vendor page',                (select count(*) from views)),
    (2,  'Tried the scenario calculator',        (select count(distinct visitor_id) from ev where event = 'calculator_used')),
    (3,  'Started building a listing',           (select count(distinct visitor_id) from ev where event = 'builder_started')),
    (4,  'Reached the listing preview',          (select count(distinct visitor_id) from ev where event = 'builder_preview')),
    (5,  'Saved a private draft',                (select count(*) from drafts where origin = 'self')),
    (6,  'Drafts prepared by our team',          (select count(*) from drafts where origin = 'assisted')),
    (7,  'Claim links opened',                   (select count(*) from drafts where origin = 'assisted' and claim_opened_at is not null)),
    (8,  'Verified account saved the draft',     (select count(*) from drafts where claimed_by is not null)),
    (9,  'Listing created',                      (select count(*) from listings)),
    (10, 'Submitted for review',                 (select count(*) from listings where status <> 'draft')),
    (11, 'Approved',                             (select count(*) from listings where status = 'approved')),
    (12, 'Completed (3 photos + 1 package)',     (select count(*) from listings where status = 'approved' and photos >= 3 and packages >= 1)),
    (13, 'Received a genuine enquiry',           (select count(*) from listings where status = 'approved' and id in (select vendor_id from genuine_enquiries))),
    -- The success metric across ALL genuine vendors, however they joined.
    (14, 'All approved genuine vendors',         (select count(*) from public.service_providers sp
                                                   where sp.status = 'approved' and not coalesce(sp.is_demo, false)
                                                     and sp.owner_user_id::text not in (select id from test_users))),
    (15, '…of which received a genuine enquiry', (select count(*) from public.service_providers sp
                                                   where sp.status = 'approved' and not coalesce(sp.is_demo, false)
                                                     and sp.owner_user_id::text not in (select id from test_users)
                                                     and sp.id in (select vendor_id from genuine_enquiries)))
  ) as f(step, stage, people)
  where public.is_admin();
$$;
revoke all on function public.admin_vendor_journey_funnel(integer) from public, anon;
grant execute on function public.admin_vendor_journey_funnel(integer) to authenticated;

drop function if exists public.save_quote_profile(text, text[], text, integer, integer, integer, text, integer, boolean);
drop function if exists public.my_quote_profile(text);
drop function if exists public.quote_profile_complete(text[], text, integer);
do $unpatch$
declare
  def text := pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure);
begin
  execute replace(def, 'if c.packages < 1 and not c.complete then', 'if c.packages < 1 then');
end;
$unpatch$;

drop table if exists public.service_provider_quote_ranges;
alter table public.service_providers
  drop constraint if exists service_providers_price_display_fields,
  drop column if exists public_range_max,
  drop column if exists public_range_min,
  drop column if exists price_from,
  drop column if exists price_display,
  drop column if exists quote_reply_hours,
  drop column if exists quote_needs,
  drop column if exists quote_services;
drop function if exists public.quote_services_valid(text[]);
