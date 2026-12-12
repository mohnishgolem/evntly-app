-- IndexNow: tell Bing about new, changed and removed public pages once a
-- day (see src/app/api/cron/indexnow/route.ts).
--
-- indexnow_state remembers the fingerprint of each URL last accepted by
-- IndexNow, so only real changes are resubmitted. Public URLs and hashes
-- only: no personal data. Service role only.

create table if not exists public.indexnow_state (
  url text primary key,
  fingerprint text not null,
  sent_at timestamptz not null default now()
);

alter table public.indexnow_state enable row level security;
-- No policies: anon and authenticated can't read or write it.
revoke all on table public.indexnow_state from anon, authenticated;

-- Daily at 19:20 UTC (06:20 Sydney in summer, 05:20 in winter).
select cron.unschedule(jobid) from cron.job where jobname = 'indexnow';
select cron.schedule(
  'indexnow',
  '20 19 * * *',
  $$
  select net.http_post(
    url := (select value from public.app_settings where key = 'site_url') || '/api/cron/indexnow',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select value from public.app_settings where key = 'cron_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
