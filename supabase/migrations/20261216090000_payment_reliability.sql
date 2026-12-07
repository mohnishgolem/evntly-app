-- Payment reliability (Phase 1).
--
-- 1. Which path recorded each payment (webhook, the customer's browser, or the
--    reconcile sweep) and whether Stripe's webhook for it ever arrived. A
--    payment recorded without its webhook 15+ minutes later means webhook
--    deliveries are failing, not just quiet.
-- 2. A log of refused webhook deliveries: reason code, sizes and user agent
--    only, never the body, signature or secrets. Kept 30 days.
-- 3. A sweep every 5 minutes that records payments Stripe completed but
--    Evntly missed (browser closed while the webhook was down).
--
-- Rollback: select cron.unschedule('payments-reconcile');
--           drop table public.stripe_webhook_rejections;
--           alter table public.payment_milestones drop column confirmed_via, drop column webhook_confirmed_at;
-- (The app tolerates the columns being absent only on the pre-Phase-1 code.)

alter table public.payment_milestones
  add column if not exists confirmed_via text check (confirmed_via in ('webhook', 'browser', 'reconcile')),
  add column if not exists webhook_confirmed_at timestamptz;

-- Payments recorded before this change all came from the webhook.
update public.payment_milestones
  set confirmed_via = 'webhook', webhook_confirmed_at = coalesce(funded_at, updated_at)
  where funded_at is not null and confirmed_via is null;

create index if not exists payment_milestones_in_flight_idx on public.payment_milestones (updated_at)
  where checkout_session_id is not null and funding_status in ('unfunded', 'processing');

create table if not exists public.stripe_webhook_rejections (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  reason text not null check (reason in ('stripe_not_configured', 'no_webhook_secret', 'missing_signature', 'bad_signature')),
  signature_present boolean not null,
  body_bytes integer not null default 0,
  user_agent text check (user_agent is null or length(user_agent) <= 200)
);
create index if not exists stripe_webhook_rejections_received_idx on public.stripe_webhook_rejections (received_at desc);
alter table public.stripe_webhook_rejections enable row level security;
revoke all on public.stripe_webhook_rejections from anon, authenticated;

create or replace function public.purge_stripe_webhook_rejections()
returns void language sql security definer set search_path = '' as $$
  delete from public.stripe_webhook_rejections where received_at < now() - interval '30 days';
$$;
revoke all on function public.purge_stripe_webhook_rejections() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname in ('payments-reconcile', 'purge-stripe-webhook-rejections');
select cron.schedule(
  'payments-reconcile',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select value from public.app_settings where key = 'site_url') || '/api/cron/payments-reconcile',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select value from public.app_settings where key = 'cron_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
select cron.schedule('purge-stripe-webhook-rejections', '41 3 * * *', $$select public.purge_stripe_webhook_rejections()$$);
