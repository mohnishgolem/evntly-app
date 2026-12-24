-- Rollback for 20261209090000_listing_submitted_at.sql (drops the timestamps).
drop trigger if exists service_providers_submitted_at on public.service_providers;
drop trigger if exists service_providers_submitted_at_insert on public.service_providers;
drop function if exists public.stamp_listing_submitted_at();
drop function if exists public.clear_listing_submitted_at();
alter table public.service_providers drop column if exists submitted_at;
