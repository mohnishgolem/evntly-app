-- Production error groups seen in the last 26 hours, with 7-day context.
-- Read-only; runs as evntly_agent_ro (no user_id or user_agent).
-- One row per fingerprint (same error, ids and numbers stripped).
with recent as (
  select fingerprint
  from public.error_events
  where created_at > now() - interval '26 hours'
  group by fingerprint
)
select e.fingerprint,
       (array_agg(e.source order by e.created_at desc))[1]                       as source,
       count(*) filter (where e.created_at > now() - interval '26 hours')        as last_26h,
       count(*)                                                                    as last_7d,
       count(distinct coalesce(e.route, e.path))                                  as places,
       min(e.created_at)                                                           as first_seen_7d,
       max(e.created_at)                                                           as last_seen,
       (array_agg(coalesce(e.route, e.path) order by e.created_at desc))[1]      as last_where,
       (array_agg(e.digest order by e.created_at desc))[1]                        as last_digest,
       left((array_agg(e.message order by e.created_at desc))[1], 500)           as message,
       left((array_agg(e.stack order by e.created_at desc))[1], 2500)            as stack
from public.error_events e
join recent r using (fingerprint)
where e.created_at > now() - interval '7 days'
group by e.fingerprint
order by last_26h desc, last_seen desc
limit 25;
