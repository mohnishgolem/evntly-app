-- Evntly vendor KPIs (definitions from 2 Dec 2026; see SKILL.md "Metric
-- definitions" and its changelog). READ-ONLY. Needs the vendor-acquisition
-- release migrations (public.listing_completion with category rules).
--
-- Units (never mixed in one number):
--   prospects   distinct businesses in the outreach pipeline (vendor_prospects,
--               one per normalised business name)
--   accounts    distinct genuine vendor accounts (one per lower-cased email)
--   businesses  distinct genuine listings (service_providers rows), counted
--               ONCE however many application records or invitations they have
--
-- Headline KPI: genuine published Sydney businesses.
-- Location (from the listing's own postcode; Evntly's service-area field
-- locations_serviced is self-declared, so it's shown, never used to promote
-- a listing to Sydney):
--   sydney    postcode in Greater Sydney (2000-2249, 2555-2574, 2740-2786)
--   outside   any other postcode
--   unknown   no postcode yet: reported separately, NOT counted as Sydney
--
-- Test / internal accounts: the canonical block below. The same block is in
-- every current query (vendor_kpis.sql, claim-first-pilot-scorecard.sql);
-- tests/unit/reporting-sql.test.ts pins it. Legacy queries keep their own
-- equivalent row-level rules (verified_vendors.sql etc.) so history doesn't move.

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
accounts as (
  -- one row per lower-cased email (someone with two accounts counts once)
  select distinct on (lower(u.email)) u.id::text as user_id
  from public.users u
  join auth.users au on au.id::text = u.id::text
  where u.role = 'vendor'
    and u.id::text not in (select user_id from test_accounts)
  order by lower(u.email), u.created_at
),
businesses as (
  select sp.id::text as provider_id, sp.owner_user_id::text as user_id, sp.status,
    case
      when sp.postcode ~ '^(20[0-9][0-9]|21[0-9][0-9]|22[0-4][0-9]|255[5-9]|256[0-9]|257[0-4]|27[4-7][0-9]|278[0-6])$' then 'sydney'
      when nullif(btrim(sp.postcode), '') is not null then 'outside'
      else 'unknown'
    end as location,
    (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
    (select count(*) from public.vendor_packages vp where vp.provider_id = sp.id and vp.active) as packages,
    coalesce((select c.complete from public.listing_completion(sp.id::text) c), false) as complete_mandatory
  from public.service_providers sp
  where sp.id::text not in (select provider_id from test_listings)
    and sp.owner_user_id is not null
),
claimed as (
  -- invitations claimed by a genuine account; a business re-invited twice counts once
  select distinct d.claimed_by::text as user_id, d.provider_id, (d.ownership_verified_at is not null) as verified
  from public.vendor_listing_drafts d
  where d.claimed_at is not null and d.revoked_at is null
    and d.claimed_by::text not in (select user_id from test_accounts)
),
prospects as (
  select distinct on (coalesce(p.business_name_normalized, lower(btrim(p.business_name)))) p.*
  from public.vendor_prospects p
  where p.business_name !~* '(^|[^a-z])(qa|test)([^a-z]|$)'
    and coalesce(split_part(lower(p.email), '@', 2), '') !~ '(^example\.(com|net|org)$|\.(test|invalid|example|localhost)$|^evntlyapp\.com$)'
  order by coalesce(p.business_name_normalized, lower(btrim(p.business_name))), p.do_not_contact, p.updated_at desc
)
select metric, unit, n from (
  select 10 as ord, 'interested'                       as metric, 'prospects'  as unit, count(*)::int as n from prospects where stage = 'interested' and not do_not_contact
  union all select 20, 'vendor accounts',                         'accounts',   count(*)::int from accounts
  union all select 30, 'claimed + ownership verified',            'accounts',   count(distinct user_id)::int from claimed where verified
  union all select 31, 'claimed, ownership NOT yet verified',     'accounts',   count(distinct user_id)::int from claimed where not verified and user_id not in (select user_id from claimed where verified)
  union all select 40, 'completed (category mandatory rule)',     'businesses', count(*)::int from businesses where complete_mandatory
  union all select 50, 'submitted (pending review or approved)',  'businesses', count(*)::int from businesses where status in ('pending_review', 'approved')
  union all select 60, 'published (approved)',                    'businesses', count(*)::int from businesses where status = 'approved'
  union all select 61, 'KPI: published, Sydney postcode',         'businesses', count(*)::int from businesses where status = 'approved' and location = 'sydney'
  union all select 62, 'published, postcode outside Sydney',      'businesses', count(*)::int from businesses where status = 'approved' and location = 'outside'
  union all select 63, 'published, location unknown (no postcode)', 'businesses', count(*)::int from businesses where status = 'approved' and location = 'unknown'
  union all select 70, 'optimised (published + 3+ photos)',       'businesses', count(*)::int from businesses where status = 'approved' and photos >= 3
  union all select 90, 'legacy completed (pre 2 Dec: approved + 3 photos + package)', 'businesses', count(*)::int from businesses where status = 'approved' and photos >= 3 and packages >= 1
) m
order by ord;
