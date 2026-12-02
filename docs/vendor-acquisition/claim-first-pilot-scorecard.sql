-- Claim-first PILOT scorecard. READ-ONLY. One row per measure:
--   measure | vendors (n) | out of (denominator) | pct
-- Unit: pilot participants = BUSINESSES (prospects) selected for the pilot.
--
-- 1. Paste the selected prospects' ids into `cohort` below (Admin pipeline /
--    vendor_prospects.id), every interested vendor chosen for the pilot,
--    INCLUDING those who never give an email or never get an invitation.
--    Keep the list in docs/vendor-acquisition/pilot-cohort.md.
-- 2. Run with the production read-only connection.
--
-- Repeated invitations: a business with several drafts is ONE participant;
-- its most advanced draft is used (claimed first, then the newest).
-- Missing timestamps are counted ("... missing") rather than silently dropped;
-- percentages are null when the denominator is 0.
-- Technical failures: attributed through the browser id stored on the
-- invitation when the owner presses "Claim my profile" (no personal data). A
-- failure is RECOVERABLE if the vendor got past that step afterwards, BLOCKING
-- if they never did. Failures from browsers not linked to a participant are
-- shown as "unattributed" (in pilot mode only pilot invitations can produce them).
-- Companion: claim-first-pilot-journeys.sql (where each vendor stops).

with cohort(prospect_id) as (
  values
    (null::uuid) -- replace with ('<prospect uuid>'::uuid), (...) for each selected business
),
c as (select distinct prospect_id from cohort where prospect_id is not null),
p as (select pr.* from public.vendor_prospects pr join c on c.prospect_id = pr.id),
drafts_ranked as (
  select d.*, row_number() over (partition by d.prospect_id order by (d.claimed_at is not null) desc, d.created_at desc) as rk,
         count(*) over (partition by d.prospect_id) as invitations
  from public.vendor_listing_drafts d
  join c on c.prospect_id = d.prospect_id
  where d.origin = 'assisted'
),
d as (select * from drafts_ranked where rk = 1),
apps as (
  -- one application per business; "sent back" history comes from the review
  -- audit log, so a business that was sent back and resubmitted still counts
  select ba.provider_id, ba.submitted_at,
         case when ba.status = 'approved' then ba.decided_at end as approved_at,
         (ba.status in ('needs_changes', 'rejected') or exists (
            select 1 from public.admin_audit_log l
            where l.target_table = 'beta_applications' and l.target_id = ba.id::text
              and l.new_value->>'status' in ('needs_changes', 'rejected'))) as rejected
  from public.beta_applications ba
  where ba.provider_id in (select provider_id from d where provider_id is not null)
),
ev as (
  select e.draft_id, e.action, count(*) as n from public.vendor_listing_draft_events e
  where e.draft_id in (select id from d)
  group by e.draft_id, e.action
),
fails as (
  select d.id as draft_id, f.event, max(f.created_at) as last_at
  from d join public.funnel_events f on f.visitor_id = d.visitor_id
  where d.visitor_id is not null and f.event in ('code_failed', 'photo_failed')
  group by d.id, f.event
),
v as (
  select p.id as prospect_id, p.replied_at as interest_at,
    d.id as draft_id, coalesce(d.invitations, 0) as invitations,
    (d.email_source = 'owner_provided') as gave_email,
    (d.id is not null and (d.link_sent_at is not null or exists (select 1 from ev where ev.draft_id = d.id and ev.action = 'link_issued'))) as invited,
    d.claim_opened_at, d.claimed_at, d.ownership_method, d.ownership_verified_at,
    sp.status as listing_status, a.submitted_at, a.approved_at, coalesce(a.rejected, false) as rejected,
    (sp.status in ('pending_review', 'approved')) as submitted,
    (sp.status = 'approved') as published,
    (coalesce((select n from ev where ev.draft_id = d.id and ev.action = 'code_sent'), 0)
      + coalesce((select n from ev where ev.draft_id = d.id and ev.action = 'code_replaced'), 0)) as manual_codes,
    exists (select 1 from public.listing_setup_requests r where r.provider_id = d.provider_id) as asked_setup,
    exists (select 1 from ev where ev.draft_id = d.id and ev.action = 'link_requested') as asked_new_link,
    exists (select 1 from ev where ev.draft_id = d.id and ev.action = 'removal_requested') as asked_removal,
    (select last_at from fails where fails.draft_id = d.id and event = 'code_failed') as code_failed_at,
    (select last_at from fails where fails.draft_id = d.id and event = 'photo_failed') as photo_failed_at
  from p
  left join d on d.prospect_id = p.id
  left join public.service_providers sp on sp.id::text = d.provider_id
  left join apps a on a.provider_id = d.provider_id
),
w as (
  select *,
    (manual_codes > 0 or asked_setup or asked_new_link or asked_removal or ownership_method = 'email_review') as needed_staff,
    (code_failed_at is not null and claimed_at is null) as blocked_code,
    (code_failed_at is not null and claimed_at is not null) as recovered_code,
    (photo_failed_at is not null and not coalesce(submitted, false)) as blocked_photo,
    (photo_failed_at is not null and coalesce(submitted, false)) as recovered_photo
  from v
),
pilot_window as (select min(coalesce(interest_at, claim_opened_at)) as since from w),
m(ord, measure, n, denom) as (
  select 1,  'selected interested businesses', count(*), count(*) from w
  union all select 2,  'gave an email (interest -> email)', count(*) filter (where gave_email), count(*) from w
  union all select 3,  'got an invitation link', count(*) filter (where invited), count(*) from w
  union all select 4,  'opened the link', count(*) filter (where claim_opened_at is not null), count(*) filter (where invited) from w
  union all select 5,  'claimed (all paths)', count(*) filter (where claimed_at is not null), count(*) from w
  union all select 6,  'claimed via email-first (owner gave email)', count(*) filter (where claimed_at is not null and ownership_method = 'email_match'), count(*) filter (where gave_email) from w
  union all select 7,  'claimed via channel-code fallback', count(*) filter (where claimed_at is not null and ownership_method = 'channel_code'), count(*) filter (where invited and not coalesce(gave_email, false)) from w
  union all select 8,  'claimed, ownership verified', count(*) filter (where claimed_at is not null and ownership_verified_at is not null), count(*) filter (where claimed_at is not null) from w
  union all select 9,  'claimed, ownership NOT verified', count(*) filter (where claimed_at is not null and ownership_verified_at is null), count(*) filter (where claimed_at is not null) from w
  union all select 10, 'submitted (claim -> submission)', count(*) filter (where submitted), count(*) filter (where claimed_at is not null) from w
  union all select 11, 'published (submission -> publication)', count(*) filter (where published), count(*) filter (where submitted) from w
  union all select 12, 'sent back or rejected at review', count(*) filter (where rejected), count(*) filter (where submitted or rejected) from w
  union all select 13, 'needed staff (unique vendors)', count(*) filter (where needed_staff), count(*) filter (where draft_id is not null) from w
  union all select 14, '  of which: manual ownership code', count(*) filter (where manual_codes > 0), count(*) filter (where draft_id is not null) from w
  union all select 15, '  of which: asked us to set it up', count(*) filter (where asked_setup), count(*) filter (where draft_id is not null) from w
  union all select 16, '  of which: asked for a new link', count(*) filter (where asked_new_link), count(*) filter (where draft_id is not null) from w
  union all select 17, '  of which: asked to be removed (to confirm)', count(*) filter (where asked_removal), count(*) filter (where draft_id is not null) from w
  union all select 18, 're-invited (more than one draft)', count(*) filter (where invitations > 1), count(*) filter (where draft_id is not null) from w
  -- Headline pass mark (Sai, 3 Dec): ready to go wide when >= 7 in 10 invited
  -- vendors submit without any of the staff help counted in row 13.
  union all select 19, 'finished without our help (submitted, no staff)', count(*) filter (where submitted and not needed_staff), count(*) filter (where invited) from w
  union all select 20, 'code failure, recovered (claimed later)', count(*) filter (where recovered_code), count(*) filter (where claim_opened_at is not null) from w
  union all select 21, 'code failure, BLOCKING (never claimed)', count(*) filter (where blocked_code), count(*) filter (where claim_opened_at is not null) from w
  union all select 22, 'photo failure, recovered (submitted later)', count(*) filter (where recovered_photo), count(*) filter (where claimed_at is not null) from w
  union all select 23, 'photo failure, BLOCKING (not submitted)', count(*) filter (where blocked_photo), count(*) filter (where claimed_at is not null) from w
  union all select 24, 'unattributed claim-first failures since pilot start (events)',
    (select count(*) from public.funnel_events f, pilot_window pw
     where f.created_at >= pw.since and f.event in ('code_failed', 'photo_failed')
       and (f.visitor_id is null or f.visitor_id not in (select visitor_id from public.vendor_listing_drafts where visitor_id is not null and id in (select draft_id from w where draft_id is not null)))),
    null
  union all select 30, 'interest timestamp missing (replied_at)', count(*) filter (where interest_at is null), count(*) from w
  union all select 31, 'submitted but submission time missing', count(*) filter (where submitted and submitted_at is null), count(*) filter (where submitted) from w
),
t(ord, measure, n, hours) as (
  select 40, 'median hours interest -> claim', count(*) filter (where claimed_at is not null and interest_at is not null),
    percentile_cont(0.5) within group (order by extract(epoch from (claimed_at - interest_at)) / 3600.0) filter (where claimed_at is not null and interest_at is not null and claimed_at >= interest_at) from w
  union all select 41, 'median hours claim -> submission', count(*) filter (where submitted_at is not null and claimed_at is not null),
    percentile_cont(0.5) within group (order by extract(epoch from (submitted_at - claimed_at)) / 3600.0) filter (where submitted_at is not null and claimed_at is not null and submitted_at >= claimed_at) from w
  union all select 42, 'median hours submission -> publication', count(*) filter (where approved_at is not null and submitted_at is not null),
    percentile_cont(0.5) within group (order by extract(epoch from (approved_at - submitted_at)) / 3600.0) filter (where approved_at is not null and submitted_at is not null and approved_at >= submitted_at) from w
)
select measure, vendors, out_of, pct, median_hours from (
  select ord, measure, n::int as vendors, denom::int as out_of,
         case when denom > 0 then round(100.0 * n / denom) end as pct, null::numeric as median_hours
  from m
  union all
  select ord, measure, n::int, null, null, round(hours::numeric, 1) from t
) r
order by ord;
