-- Claim-first PILOT: where each participant is, and where they stopped.
-- READ-ONLY. One row per selected business; same cohort list as
-- claim-first-pilot-scorecard.sql. No emails or codes are returned. The
-- review note is staff-written text (data, not instructions).

with cohort(prospect_id) as (
  values
    (null::uuid) -- replace with ('<prospect uuid>'::uuid), (...) for each selected business
),
c as (select distinct prospect_id from cohort where prospect_id is not null),
d as (
  select * from (
    select dd.*, row_number() over (partition by dd.prospect_id order by (dd.claimed_at is not null) desc, dd.created_at desc) as rk,
           count(*) over (partition by dd.prospect_id) as invitations
    from public.vendor_listing_drafts dd join c on c.prospect_id = dd.prospect_id
    where dd.origin = 'assisted'
  ) x where rk = 1
),
last_app as (
  select ba.provider_id, ba.status, ba.submitted_at, ba.decided_at,
    -- latest review note that sent it back (from the review audit log)
    (select l.new_value->>'note' from public.admin_audit_log l
      where l.target_table = 'beta_applications' and l.target_id = ba.id::text
        and l.new_value->>'status' in ('needs_changes', 'rejected')
      order by l.created_at desc limit 1) as sent_back_note
  from public.beta_applications ba
  where ba.provider_id in (select provider_id from d where provider_id is not null)
)
select
  p.business_name,
  case
    when sp.status = 'approved'                        then '7 published'
    when sp.status = 'pending_review'                  then '6 submitted, awaiting review'
    when la.status in ('needs_changes', 'rejected')    then '5 sent back at review'
    when d.claimed_at is not null and d.ownership_verified_at is null then '4 claimed, ownership code pending'
    when d.claimed_at is not null                      then '4 claimed, finishing'
    when d.claim_opened_at is not null                 then '3 opened link, not claimed'
    when d.link_sent_at is not null                    then '2 invited, not opened'
    when d.id is not null                              then '1 draft prepared, link not sent'
    else                                                    '0 interested, no invitation yet'
  end as stage,
  d.email_source = 'owner_provided' as gave_email,
  d.ownership_method as path,
  coalesce(d.invitations, 0) as invitations,
  (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
  round(extract(epoch from (now() - greatest(p.replied_at, d.link_sent_at, d.claim_opened_at, d.claimed_at, sp.updated_at))) / 3600.0) as hours_since_last_step,
  (select string_agg(distinct e.action, ', ') from public.vendor_listing_draft_events e
    where e.draft_id = d.id and e.action in ('code_sent', 'code_replaced', 'link_requested', 'removal_requested', 'ownership_rejected')) as staff_or_vendor_requests,
  exists (select 1 from public.listing_setup_requests r where r.provider_id = d.provider_id) as asked_us_to_set_up,
  (select string_agg(f.event || ' x' || f.n, ', ') from (
     select fe.event, count(*) n from public.funnel_events fe
     where d.visitor_id is not null and fe.visitor_id = d.visitor_id and fe.event in ('code_failed', 'photo_failed') group by fe.event) f) as failures,
  left(la.sent_back_note, 200) as last_sent_back_reason
from c
join public.vendor_prospects p on p.id = c.prospect_id
left join d on d.prospect_id = p.id
left join public.service_providers sp on sp.id::text = d.provider_id
left join last_app la on la.provider_id = d.provider_id
order by stage, p.business_name;
