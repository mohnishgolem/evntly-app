-- Rollback for 20261210090000_outreach_workers.sql
drop function if exists public.my_outreach_signups();
drop function if exists public.my_outreach_worker();
drop function if exists public.admin_outreach_workers();
drop function if exists public.admin_set_outreach_worker_active(uuid, boolean);
drop function if exists public.admin_add_outreach_worker(text, text);
drop function if exists public.outreach_status_label(text);
drop index if exists public.beta_applications_campaign_idx;
drop table if exists public.outreach_workers;
