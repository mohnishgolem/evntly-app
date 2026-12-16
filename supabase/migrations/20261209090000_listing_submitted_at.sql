-- When a listing was submitted for review (approved by Sai 2 Dec 2026, as a
-- follow-up to the vendor-acquisition release). Lets the daily conversion
-- report measure real "interest → submitted" times instead of using
-- updated_at as an upper bound.
--
-- Set by the database only: a BEFORE UPDATE trigger stamps it whenever the
-- status moves INTO 'pending_review' (submit_listing_for_review() or an admin
-- action), and otherwise keeps the old value, so an owner can't write it.
-- Re-submitting after a rejection stamps the new time. No backfill: earlier
-- listings stay null and the report falls back to updated_at for them.
--
-- Rollback: supabase/rollbacks/20261209090000_listing_submitted_at.down.sql

alter table public.service_providers add column if not exists submitted_at timestamptz;

create or replace function public.stamp_listing_submitted_at()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.status = 'pending_review' and old.status is distinct from 'pending_review' then
    new.submitted_at := now();
  else
    new.submitted_at := old.submitted_at;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_listing_submitted_at() from public, anon, authenticated;

drop trigger if exists service_providers_submitted_at on public.service_providers;
create trigger service_providers_submitted_at
  before update on public.service_providers
  for each row execute function public.stamp_listing_submitted_at();

-- New rows can't arrive already stamped.
create or replace function public.clear_listing_submitted_at()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  new.submitted_at := case when new.status = 'pending_review' then now() end;
  return new;
end;
$$;
revoke all on function public.clear_listing_submitted_at() from public, anon, authenticated;

drop trigger if exists service_providers_submitted_at_insert on public.service_providers;
create trigger service_providers_submitted_at_insert
  before insert on public.service_providers
  for each row execute function public.clear_listing_submitted_at();
