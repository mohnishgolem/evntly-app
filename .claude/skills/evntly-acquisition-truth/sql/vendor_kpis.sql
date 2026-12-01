-- Evntly vendor KPIs, one row per stage (definitions changed 2 Dec 2026, see
-- SKILL.md "Metric definitions"). Read-only. Needs the vendor-acquisition
-- release migrations (public.listing_completion with category rules).
--
-- Headline KPI: genuine published Sydney vendors (stage 5, Sydney rule below).
--
-- Stages (separate, NOT a funnel: a self-serve vendor has no claim, so
-- stage 2 doesn't apply to them):
--   1 interested            prospects who said yes (vendor_prospects.stage = 'interested', not do-not-contact)
--   2 claimed_verified      accounts that claimed a prepared invitation AND proved ownership
--   3 completed_mandatory   listing meets its category's mandatory rule (listing_completion().complete:
--                           1 photo, the category's description minimum, a package or quote details)
--   4 submitted             listing sent for review (pending_review) or already approved
--   5 published             listing approved (live)
--   6 optimised             published + 3 or more portfolio items (recommended, never required)
--   legacy_completed        the pre-2-Dec definition (approved + >= 3 photos + >= 1 active package),
--                           kept so history stays comparable. Retire after a quarter of overlap.
--
-- Test / internal accounts: the same rules as verified_vendors.sql, plus the
-- reserved test domains (example.com/net/org, *.test, *.invalid, *.example,
-- *.localhost) every synthetic test vendor uses.
-- Sydney: a postcode in the Greater Sydney ranges (2000-2249, 2555-2574,
-- 2740-2786), or no postcode yet (Evntly only lists Sydney vendors today).

with vendors as (
  select
    u.id as user_id,
    sp.id as provider_id,
    sp.status,
    sp.postcode,
    (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
    (select count(*) from public.vendor_packages vp where vp.provider_id = sp.id and vp.active) as packages,
    (select c.complete from public.listing_completion(sp.id::text) c) as complete_mandatory,
    exists (select 1 from public.vendor_listing_drafts d where d.claimed_by::text = u.id::text and d.ownership_verified_at is not null) as claimed_verified,
    (
      u.role = 'admin'
      or coalesce(sp.is_demo, false)
      or split_part(lower(u.email), '@', 2) = 'evntlyapp.com'
      or split_part(lower(u.email), '@', 2) ~ '^example\.(com|net|org)$'
      or split_part(lower(u.email), '@', 2) ~ '\.(test|invalid|example|localhost)$'
      or coalesce(ba.campaign, '') ilike 'qa%'
      or coalesce(sp.name, '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
      or split_part(lower(u.email), '@', 1) ~ '\+(qa|test)'
      or coalesce(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name', '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
      or u.id::text in ('75ff584a-0dc5-41cc-b69e-566f4bd731fa')
    ) as is_test
  from public.users u
  join auth.users au on au.id::text = u.id::text
  left join public.service_providers sp on sp.owner_user_id::text = u.id::text
  left join public.beta_applications ba on ba.provider_id = sp.id
  where u.role in ('vendor', 'admin')
),
genuine as (
  select *,
    (postcode is null or postcode ~ '^(20[0-9][0-9]|21[0-9][0-9]|22[0-4][0-9]|255[5-9]|256[0-9]|257[0-4]|27[4-7][0-9]|278[0-6])$') as sydney
  from vendors where not is_test
)
select '1 interested' as stage, count(*)::int as vendors from public.vendor_prospects where stage = 'interested' and not do_not_contact
union all select '2 claimed_verified', count(distinct user_id)::int from genuine where claimed_verified
union all select '3 completed_mandatory', count(*)::int from genuine where complete_mandatory
union all select '4 submitted', count(*)::int from genuine where status in ('pending_review', 'approved')
union all select '5 published', count(*)::int from genuine where status = 'approved'
union all select '5 published_sydney (KPI)', count(*)::int from genuine where status = 'approved' and sydney
union all select '6 optimised', count(*)::int from genuine where status = 'approved' and photos >= 3
union all select 'legacy_completed (pre 2 Dec)', count(*)::int from genuine where status = 'approved' and photos >= 3 and packages >= 1
order by 1;
