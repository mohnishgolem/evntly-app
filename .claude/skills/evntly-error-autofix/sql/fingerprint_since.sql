-- Has a fixed error come back? Replace both placeholders before running:
-- :fp (16-char fingerprint) and :since (ISO time the fix was merged).
select count(*) as occurrences_since, max(created_at) as last_seen
from public.error_events
where fingerprint = ':fp'
  and created_at > ':since'::timestamptz;
