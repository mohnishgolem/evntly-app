-- Vendor acquisition by DISCOVERY SOURCE: funnel, conversion and cost per
-- approved vendor. READ-ONLY (SELECT only); run with Supabase execute_sql.
--
-- Source of a prospect, first match wins:
--   1. its research preview's source (vendor_research_previews.source:
--      csv_import, osm, directory, search_api, website, recovery_queue …);
--   2. a tag in vendor_prospects.notes: "[discovery:<source> YYYY-MM-DD]"
--      (the pilot import writes "[discovery:websearch_own_site 2026-12-03]");
--   3. 'legacy' (researched before sources were tracked).
--
-- Stages (each counted once per prospect):
--   prospects → contacted → interested (said yes / replied positively) →
--   registered (claimed a draft, or an account matches the prospect's email)
--   → submitted (listing exists and is not a draft) → approved.
--
-- Legacy prospects mostly became vendors without a draft (they signed up
-- themselves), so their submitted/approved counts here undercount: use
-- evntly-pipeline-tracker/sql/lead_to_vendor_matches.sql for those.
--
-- Spend: edit the VALUES list (A$, cash actually paid per source). The pilot
-- paid A$0: web search and site verification ran inside the Claude plan.

with spend(source, aud) as (
  values ('websearch_own_site', 0.00::numeric), ('search_api', 0.00), ('osm', 0.00), ('csv_import', 0.00), ('legacy', 0.00)
),
p as (
  select vp.id, vp.stage, vp.contacted_at, vp.replied_at, vp.do_not_contact, vp.email_normalized,
    coalesce(
      (select rp.source from public.vendor_research_previews rp where rp.prospect_id = vp.id order by rp.created_at desc limit 1),
      substring(vp.notes from '\[discovery:([a-z_]+)'),
      'legacy'
    ) as source
  from public.vendor_prospects vp
),
d as (
  select distinct on (dr.prospect_id) dr.prospect_id, dr.claimed_at, dr.provider_id
  from public.vendor_listing_drafts dr
  where dr.prospect_id is not null
  order by dr.prospect_id, dr.created_at desc
),
f as (
  select p.source,
    1 as prospect,
    (p.contacted_at is not null or p.stage in ('contacted', 'interested'))::int as contacted,
    (p.stage = 'interested')::int as interested,
    (d.claimed_at is not null or exists (select 1 from public.users u where lower(u.email) = p.email_normalized))::int as registered,
    coalesce(sp.id is not null and sp.status <> 'draft', false)::int as submitted,
    coalesce(sp.status = 'approved' and not coalesce(sp.is_demo, false), false)::int as approved
  from p
  left join d on d.prospect_id = p.id
  left join public.service_providers sp on sp.id::text = d.provider_id::text
  where not p.do_not_contact
)
select f.source,
  sum(prospect) as prospects, sum(contacted) as contacted, sum(interested) as interested,
  sum(registered) as registered, sum(submitted) as submitted, sum(approved) as approved,
  round(100.0 * sum(approved) / nullif(sum(contacted), 0), 1) as pct_contacted_to_approved,
  coalesce(s.aud, 0) as spend_aud,
  case when sum(approved) > 0 then round(coalesce(s.aud, 0) / sum(approved), 2) end as aud_per_approved_vendor
from f left join spend s on s.source = f.source
group by f.source, s.aud
order by approved desc, prospects desc;
