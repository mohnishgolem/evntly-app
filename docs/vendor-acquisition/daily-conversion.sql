-- Evntly daily vendor conversion report. READ-ONLY (Supabase execute_sql,
-- production pzeosxtdulveuywhmkfe). Works on today's production schema and
-- after the claim-first release (uses only columns both have).
--
-- Milestones are DERIVED from records we already keep, so nobody has to
-- update them by hand:
--   contacted         vendor_prospects.contacted_at / last_contacted_at
--   genuine reply     vendor_prospects.replied_at (auto-replies are reset to
--                     null with a note, see outreach rules)
--   interested        stage = 'interested', or a prepared draft exists
--   draft prepared    vendor_listing_drafts (origin 'assisted').created_at
--   claim sent        .link_sent_at        claim opened   .claim_opened_at
--   account created   auth user with the draft's email, email confirmed
--   listing saved     .claimed_at (provider_id set)
--   submitted         listing status pending_review / approved
--   approved          listing status approved (= published; suspended excluded)
--
-- Prospect ↔ draft: matched on the draft email = prospect email, or the
-- normalised business name (prospect_id isn't on production drafts yet).
--
-- Not measurable from the database (stated, never guessed):
--   * inbound response time: Instagram/Facebook messages aren't stored. The
--     report shows "our reply lag" = time from a logged reply event to our
--     next logged contact for that prospect, which is a lower bound.
--   * exact submission time: no submitted_at column; listing updated_at is
--     used as an upper bound and labelled "approx".
-- Run with :since = the cohort start (default 1 Dec 2026, Sydney time).

with params as (
  select timestamptz '2026-12-01 00:00 Australia/Sydney' as since,
         date_trunc('day', now() at time zone 'Australia/Sydney') at time zone 'Australia/Sydney' as today
),
drafts as (
  select d.id, lower(d.email) as email, d.created_at as prepared_at, d.link_sent_at, d.claim_opened_at, d.claimed_at, d.revoked_at,
         d.provider_id, d.data->>'businessName' as business_name, d.data->>'pricingModel' as pricing_model
  from public.vendor_listing_drafts d, params
  where d.origin = 'assisted' and d.created_at >= params.since
),
prospects as (
  select p.id, p.business_name, lower(p.email) as email, p.stage, p.contacted_at, p.last_contacted_at, p.replied_at,
         -- "Suren's Photography (Suren Stha)" -> "surensphotography"
         lower(regexp_replace(split_part(p.business_name, '(', 1), '[^a-zA-Z0-9]+', '', 'g')) as short_name
  from public.vendor_prospects p
  where p.do_not_contact_at is null
),
-- One row per vendor in the post-interest cohort: every prepared draft, plus
-- interested prospects that have no draft yet.
cohort as (
  select coalesce(pr.id::text, 'draft:' || d.id::text) as key, coalesce(d.business_name, pr.business_name) as vendor,
         pr.replied_at, d.prepared_at, d.link_sent_at, d.claim_opened_at, d.claimed_at, d.revoked_at, d.provider_id, d.email, d.pricing_model
  from drafts d
  left join lateral (
    select * from prospects p
    where (d.email is not null and p.email = d.email)
       or p.short_name = lower(regexp_replace(coalesce(d.business_name, ''), '[^a-zA-Z0-9]+', '', 'g'))
    order by p.replied_at desc nulls last limit 1
  ) pr on true
  union all
  -- Interested prospects without a draft. A listing they already made
  -- themselves (same email or name) counts: it carries their milestone.
  select p.id::text, p.business_name, p.replied_at, null, null, null, null, null,
         (select sp.id from public.service_providers sp
          left join public.users u on u.id::text = sp.owner_user_id::text
          where (p.email is not null and lower(u.email) = p.email)
             or lower(regexp_replace(sp.name, '[^a-zA-Z0-9]+', '', 'g')) like p.short_name || '%'
             -- "Bluebird Photo Studio" listing vs "Bluebird Photo Studio Sydney" prospect
             or (char_length(regexp_replace(sp.name, '[^a-zA-Z0-9]+', '', 'g')) >= 8
                 and p.short_name like lower(regexp_replace(sp.name, '[^a-zA-Z0-9]+', '', 'g')) || '%')
          order by sp.created_at desc limit 1),
         p.email, null
  from prospects p
  where p.stage = 'interested' and char_length(p.short_name) >= 4
    and not exists (select 1 from drafts d where (d.email is not null and d.email = p.email)
                      or p.short_name = lower(regexp_replace(coalesce(d.business_name, ''), '[^a-zA-Z0-9]+', '', 'g')))
),
status as (
  select c.*,
         au.email_confirmed_at,
         sp.status as listing_status, sp.updated_at as listing_updated_at,
         (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
         (select count(*) from public.vendor_packages vp where vp.provider_id = sp.id and vp.active) as packages
  from cohort c
  left join public.service_providers sp on sp.id = c.provider_id
  -- The account: the listing owner, else the user with the draft's email.
  left join public.users u on u.id::text = coalesce(sp.owner_user_id::text, (select u2.id::text from public.users u2 where c.email is not null and lower(u2.email) = c.email limit 1))
  left join auth.users au on au.id::text = u.id::text
),
milestones as (
  select s.*,
    case
      when listing_status = 'approved' then '9 approved'
      when listing_status = 'pending_review' then '8 submitted'
      when claimed_at is not null or provider_id is not null then '7 listing saved'
      when email_confirmed_at is not null then '6 account created'
      when claim_opened_at is not null then '5 claim opened'
      when link_sent_at is not null then '4 claim sent'
      when prepared_at is not null then '3 draft prepared'
      else '2 interested'
    end as milestone,
    case
      when revoked_at is not null and claimed_at is null then 'Link cancelled: prepare again only if they still want it'
      when listing_status = 'approved' then 'Live: ask for a review/share'
      when listing_status = 'pending_review' then 'Waiting on us: review in Admin → Vendor Approvals'
      when coalesce(claimed_at::text, provider_id::text) is not null and photos < 1 then 'Saved, no photos: offer to add photos they send'
      when coalesce(claimed_at::text, provider_id::text) is not null and packages = 0 and pricing_model = 'quote' then 'Custom quote, no package: blocked on today''s site until LISTING_QUOTE_PROFILE (do not ask for an invented price)'
      when coalesce(claimed_at::text, provider_id::text) is not null and packages = 0 then 'Saved, needs 1 package with their price (they set it)'
      when coalesce(claimed_at::text, provider_id::text) is not null and photos < 3 then 'Saved, needs 3 photos on today''s site (1 after the release)'
      when coalesce(claimed_at::text, provider_id::text) is not null then 'Has everything: nudge to tap Submit'
      when email_confirmed_at is not null then 'Account but not saved: send the save steps'
      when claim_opened_at is not null then 'Opened, not saved: send the save steps / offer a call'
      when link_sent_at is not null and link_sent_at < now() - interval '24 hours' then 'Link not opened in 24h: one nudge'
      when link_sent_at is not null then 'Link sent today: wait'
      when prepared_at is not null then 'Draft prepared, link not sent: send it'
      else 'Interested: ask for their email, then prepare the draft'
    end as next_action
  from status s
)
-- 1. Per-vendor status (the "who is stuck where" list)
select vendor, milestone, next_action,
       to_char(replied_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as replied,
       to_char(prepared_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as prepared,
       to_char(link_sent_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as link_sent,
       to_char(claim_opened_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as opened,
       to_char(claimed_at at time zone 'Australia/Sydney', 'DD Mon HH24:MI') as saved,
       listing_status, photos, packages,
       round(extract(epoch from (claimed_at - claim_opened_at)) / 60.0, 1) as open_to_save_min,
       case when listing_status in ('pending_review', 'approved') and coalesce(replied_at, prepared_at) is not null
            then round(extract(epoch from (listing_updated_at - coalesce(replied_at, prepared_at))) / 3600.0, 1) end as interest_to_submit_h_approx
from milestones
order by milestone desc, vendor;

-- 2. Funnel and drop-off (run separately; same CTEs, replace the final select):
-- select milestone, count(*) as at_stage,
--        sum(count(*)) over (order by milestone desc rows between unbounded preceding and current row) as reached
-- from milestones group by milestone order by milestone;
