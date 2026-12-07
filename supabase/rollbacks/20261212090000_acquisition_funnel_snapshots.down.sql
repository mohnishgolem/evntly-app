-- Rollback for 20261212090000_acquisition_funnel_snapshots.
-- Drops the snapshot history (counts only, rebuildable from live tables).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'acquisition-snapshot';
  end if;
end $$;
drop function if exists public.admin_listing_recovery();
drop function if exists public.admin_acquisition_snapshots(integer);
drop function if exists public.take_acquisition_snapshot();
drop table if exists public.acquisition_funnel_snapshots;
drop function if exists public.admin_category_coverage();
drop function if exists public.acquisition_coverage_now();
drop function if exists public.acquisition_prospect_category(text);
