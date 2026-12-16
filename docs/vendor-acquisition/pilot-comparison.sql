-- Claim-first pilot: email-first vs channel-code, per vendor and per cohort.
-- READ-ONLY (Supabase execute_sql). Needs 20261210090000_draft_link_events and
-- 20261209090000_listing_submitted_at (feat/listing-submitted-at).
--
-- Cohort (decided when the draft was prepared, never re-labelled):
--   email_first    the owner gave us their email before the link (draft.email set)
--   channel_code   link sent without an email; ownership proven later by a code
--                  posted in the business's own thread
-- Pilot drafts only: campaign = 'claim-first-pilot'.
--
-- Times are REAL vendor times from recorded events. Automated test runs use
-- synthetic accounts and are excluded by the canonical test block in
-- vendor_kpis.sql (their drafts never carry the pilot campaign in production).
--
-- Stages (each from its own event, never inferred):
--   sent       link_sent event (or link_sent_at), NOT link_copied
--   previewed  first link_previewed (a chat app drew a preview: not a person)
--   viewed     first link_viewed (a person's browser loaded the page)
--   opened     link_opened (pressed the claim button)
--   claimed    claimed_at (account + listing saved)
--   verified   ownership_verified_at (email_match at claim, or channel code)
--   submitted  service_providers.submitted_at (follow-up PR; else first
--              listing_submitted funnel event is not per-draft, so NULL)
--   approved   listing status 'approved'
-- Help needed: vendor_prospect_events notes starting 'ASSIST:' for the matched
-- prospect. Abandonment reason: notes starting 'ABANDON:' (their own words).

with pilot as (
  select d.id, d.data->>'businessName' as vendor, lower(d.email) as email,
         case when d.email is null then 'channel_code' else 'email_first' end as cohort,
         d.created_at as prepared_at, d.link_sent_at, d.claim_opened_at, d.claimed_at,
         d.ownership_method, d.ownership_verified_at, d.ownership_rejected_at, d.ownership_code_sent_at,
         d.provider_id, d.revoked_at
  from public.vendor_listing_drafts d
  where d.origin = 'assisted' and d.campaign = 'claim-first-pilot'
),
ev as (
  select e.draft_id,
         min(e.created_at) filter (where e.action = 'link_copied')    as copied_at,
         min(e.created_at) filter (where e.action = 'link_sent')      as sent_event_at,
         min(e.created_at) filter (where e.action = 'link_previewed') as previewed_at,
         min(e.created_at) filter (where e.action = 'link_viewed')    as viewed_at,
         count(*) filter (where e.action = 'link_viewed')             as view_sessions,
         string_agg(distinct e.note, ', ') filter (where e.action = 'link_viewed') as browsers
  from public.vendor_listing_draft_events e
  where e.draft_id in (select id from pilot)
  group by e.draft_id
),
j as (
  select p.*, ev.copied_at, coalesce(ev.sent_event_at, p.link_sent_at) as sent_at, ev.previewed_at, ev.viewed_at,
         coalesce(ev.view_sessions, 0) as view_sessions, ev.browsers,
         sp.status as listing_status, sp.submitted_at,
         (select count(*) from public.vendor_prospect_events pe
            join public.vendor_prospects pr on pr.id = pe.prospect_id
           where (lower(pr.email) = p.email or lower(regexp_replace(split_part(pr.business_name, '(', 1), '[^a-zA-Z0-9]+', '', 'g'))
                                         = lower(regexp_replace(coalesce(p.vendor, ''), '[^a-zA-Z0-9]+', '', 'g')))
             and pe.note like 'ASSIST:%') as assists,
         (select string_agg(substr(pe.note, 9), ' | ') from public.vendor_prospect_events pe
            join public.vendor_prospects pr on pr.id = pe.prospect_id
           where (lower(pr.email) = p.email or lower(regexp_replace(split_part(pr.business_name, '(', 1), '[^a-zA-Z0-9]+', '', 'g'))
                                         = lower(regexp_replace(coalesce(p.vendor, ''), '[^a-zA-Z0-9]+', '', 'g')))
             and pe.note like 'ABANDON:%') as abandon_reasons
  from pilot p
  left join ev on ev.draft_id = p.id
  left join public.service_providers sp on sp.id = p.provider_id
)
-- 1. Per vendor
select vendor, cohort,
       round(extract(epoch from (copied_at - prepared_at)) / 60.0, 1)   as staff_prep_min,   -- prepared → copied
       round(extract(epoch from (viewed_at - sent_at)) / 60.0, 1)        as sent_to_view_min,
       round(extract(epoch from (claim_opened_at - viewed_at)), 0)       as view_to_tap_s,
       round(extract(epoch from (claimed_at - claim_opened_at)), 0)      as tap_to_claim_s,   -- includes the mail app
       round(extract(epoch from (submitted_at - claimed_at)) / 60.0, 1)  as claim_to_submit_min,
       listing_status,
       case when ownership_method = 'channel_code' and ownership_verified_at is null and ownership_rejected_at is null
                 and claimed_at < now() - interval '72 hours' then 'OWNERSHIP PENDING > 72 h: check'
            when ownership_rejected_at is not null then 'ownership rejected: prepare a new draft for the real owner'
            else '' end as ownership_flag,
       previewed_at is not null as had_preview, view_sessions, browsers, assists, abandon_reasons
from j
order by cohort, prepared_at;

-- 2. Per cohort (run separately: same CTEs, replace the final select):
-- select cohort, count(*) prepared,
--        count(sent_at) sent, count(viewed_at) viewed_by_person, count(claim_opened_at) tapped,
--        count(claimed_at) claimed, count(submitted_at) submitted, count(*) filter (where listing_status = 'approved') approved,
--        percentile_cont(0.5) within group (order by extract(epoch from (claimed_at - claim_opened_at))) as median_tap_to_claim_s,
--        percentile_cont(0.5) within group (order by extract(epoch from (submitted_at - claimed_at)) / 60) as median_claim_to_submit_min,
--        percentile_cont(0.5) within group (order by extract(epoch from (copied_at - prepared_at)) / 60) as median_staff_prep_min,
--        sum(assists) assists, count(*) filter (where assists = 0 and listing_status = 'approved') unaided_live
-- from j group by cohort;
