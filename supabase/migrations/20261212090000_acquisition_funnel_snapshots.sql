-- Acquisition Sales Manager: category coverage, a nightly funnel snapshot
-- and a listing recovery list (vendor acquisition system, 7 Dec 2026;
-- docs/vendor-acquisition/acquisition-system-audit-2026-12-07.md).
--
-- The KPI is LIVE vendors: approved + listing_completion() complete + genuine
-- (not demo, owner not a test/internal account). Prospects are pipeline only.
-- Category targets: first marketplace milestone, 40–50 live vendors
-- (strategy 1 Dec 2026). Mirrors
-- .claude/skills/evntly-acquisition-truth/sql/category_coverage.sql.
--
-- * acquisition_coverage_now()      internal, one row per category
-- * admin_category_coverage()       admin + MFA wrapper
-- * acquisition_funnel_snapshots    one row per Sydney day per category,
--                                   written by pg_cron at 23:55 Sydney, no HTTP
-- * admin_acquisition_snapshots(n)  admin + MFA, last n days
-- * admin_listing_recovery()        admin + MFA: approved-but-incomplete,
--                                   waiting for review, and claim links that
--                                   stalled. Business names only, no emails
--                                   or phone numbers.
--
-- Read-only on existing tables. Never contacts anyone.
-- Rollback: supabase/rollbacks/20261212090000_acquisition_funnel_snapshots.down.sql

create or replace function public.acquisition_prospect_category(p_category text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case
    when lower(btrim(coalesce(p_category, ''))) in ('photographer', 'decorator', 'cakes_desserts', 'caterer', 'dj',
      'event_planner', 'florist', 'makeup_artist', 'celebrant', 'videographer', 'mc') then lower(btrim(p_category))
    when p_category ~* 'photo ?booth' then null
    when p_category ~* 'cake|dessert|baker|cookie|cupcake' then 'cakes_desserts'
    when p_category ~* 'florist' then 'florist'
    when p_category ~* 'decor|stylist|balloon|backdrop|hire|kids party setup' then 'decorator'
    when p_category ~* 'floral|flower' then 'florist'
    when p_category ~* 'cater|food|grazing' then 'caterer'
    when p_category ~* 'celebrant' then 'celebrant'
    when p_category ~* 'make ?up|hair' then 'makeup_artist'
    when p_category ~* 'planner|coordinat' then 'event_planner'
    when p_category ~* 'video' then 'videographer'
    when p_category ~* 'photo' then 'photographer'
    when p_category ~* '\mmc\M' then 'mc'
    when p_category ~* '\mdj\M|music|entertain' then 'dj'
  end;
$$;

create or replace function public.acquisition_coverage_now()
returns table (
  category text,
  min_target integer,
  aim integer,
  max_target integer,
  live integer,
  approved_incomplete integer,
  in_review integer,
  drafts integer,
  interested integer,
  contacted integer,
  researched integer,
  status text
)
language sql
stable
security definer
set search_path to ''
as $$
  with targets(category, min_n, target_n, max_n, ord) as (
    values
      ('photographer', 3, 5, 5, 1), ('decorator', 3, 5, 6, 2), ('cakes_desserts', 3, 5, 6, 3),
      ('caterer', 3, 5, 5, 4), ('dj', 3, 4, 5, 5), ('event_planner', 3, 4, 5, 6),
      ('florist', 3, 4, 5, 7), ('makeup_artist', 3, 4, 5, 8), ('celebrant', 3, 3, 5, 9),
      ('videographer', 3, 3, 4, 10), ('mc', 3, 3, 4, 11)
  ),
  test_users as (select id from public.internal_test_user_ids() as t(id)),
  listings as (
    select sp.service_type::text as category, sp.status::text as status,
      coalesce((select c.complete from public.listing_completion(sp.id) c), false) as complete
    from public.service_providers sp
    where not coalesce(sp.is_demo, false)
      and sp.status::text in ('draft', 'pending_review', 'approved')
      and coalesce(sp.owner_user_id::text, '') not in (select id from test_users)
  ),
  prospects as (
    select public.acquisition_prospect_category(p.category) as category, p.stage::text as stage
    from public.vendor_prospects p
    where not coalesce(p.do_not_contact, false)
  ),
  counts as (
    select t.category, t.min_n, t.target_n, t.max_n, t.ord,
      (select count(*) from listings l where l.category = t.category and l.status = 'approved' and l.complete)::int as live,
      (select count(*) from listings l where l.category = t.category and l.status = 'approved' and not l.complete)::int as approved_incomplete,
      (select count(*) from listings l where l.category = t.category and l.status = 'pending_review')::int as in_review,
      (select count(*) from listings l where l.category = t.category and l.status = 'draft')::int as drafts,
      (select count(*) from prospects p where p.category = t.category and p.stage = 'interested')::int as interested,
      (select count(*) from prospects p where p.category = t.category and p.stage in ('contacted', 'replied'))::int as contacted,
      (select count(*) from prospects p where p.category = t.category and p.stage in ('discovered', 'verified'))::int as researched
    from targets t
  )
  select category, min_n, target_n, max_n, live, approved_incomplete, in_review, drafts, interested, contacted, researched,
    case when live >= max_n then 'full' when live >= target_n then 'covered' when live >= min_n then 'thin' else 'gap' end
  from counts
  order by ord;
$$;
revoke all on function public.acquisition_coverage_now() from public, anon, authenticated;

create or replace function public.admin_category_coverage()
returns table (
  category text, min_target integer, aim integer, max_target integer, live integer, approved_incomplete integer,
  in_review integer, drafts integer, interested integer, contacted integer, researched integer, status text
)
language sql
stable
security definer
set search_path to ''
as $$
  select * from public.acquisition_coverage_now() where public.is_admin();
$$;
revoke all on function public.admin_category_coverage() from public, anon;
grant execute on function public.admin_category_coverage() to authenticated;

create table if not exists public.acquisition_funnel_snapshots (
  snapshot_date date not null,
  category text not null,
  live integer not null default 0,
  approved_incomplete integer not null default 0,
  in_review integer not null default 0,
  drafts integer not null default 0,
  interested integer not null default 0,
  contacted integer not null default 0,
  researched integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (snapshot_date, category)
);
alter table public.acquisition_funnel_snapshots enable row level security;
revoke all on public.acquisition_funnel_snapshots from public, anon, authenticated;

-- Idempotent: re-running on the same Sydney day overwrites that day's rows.
create or replace function public.take_acquisition_snapshot()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  d date := (now() at time zone 'Australia/Sydney')::date;
  n integer;
begin
  insert into public.acquisition_funnel_snapshots
    (snapshot_date, category, live, approved_incomplete, in_review, drafts, interested, contacted, researched)
  select d, c.category, c.live, c.approved_incomplete, c.in_review, c.drafts, c.interested, c.contacted, c.researched
  from public.acquisition_coverage_now() c
  on conflict (snapshot_date, category) do update set
    live = excluded.live, approved_incomplete = excluded.approved_incomplete, in_review = excluded.in_review,
    drafts = excluded.drafts, interested = excluded.interested, contacted = excluded.contacted,
    researched = excluded.researched, created_at = now();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.take_acquisition_snapshot() from public, anon, authenticated;

create or replace function public.admin_acquisition_snapshots(p_days integer default 30)
returns table (
  snapshot_date date, category text, live integer, approved_incomplete integer, in_review integer,
  drafts integer, interested integer, contacted integer, researched integer
)
language sql
stable
security definer
set search_path to ''
as $$
  select s.snapshot_date, s.category, s.live, s.approved_incomplete, s.in_review, s.drafts, s.interested, s.contacted, s.researched
  from public.acquisition_funnel_snapshots s
  where public.is_admin()
    and s.snapshot_date >= (now() at time zone 'Australia/Sydney')::date - least(greatest(p_days, 1), 365)
  order by s.snapshot_date, s.category;
$$;
revoke all on function public.admin_acquisition_snapshots(integer) from public, anon;
grant execute on function public.admin_acquisition_snapshots(integer) to authenticated;

-- Who to help today. One row per stuck listing or stalled claim link.
--   approved_incomplete: approved but missing photos / package / description
--   in_review:           waiting on us (Admin → Approvals), no vendor message
--   claim_stalled:       assisted draft link sent >= 3 days ago, not claimed
create or replace function public.admin_listing_recovery()
returns table (
  kind text,
  ref_id text,
  business_name text,
  category text,
  photos integer,
  min_photos integer,
  packages integer,
  description_ok boolean,
  since timestamptz,
  days_waiting integer
)
language sql
stable
security definer
set search_path to ''
as $$
  with test_users as (select id from public.internal_test_user_ids() as t(id)),
  sp as (
    select sp.id, sp.name, sp.service_type::text as category, sp.status::text as status,
      sp.created_at as since, c.photos, c.min_photos, c.packages, c.description_ok, c.complete
    from public.service_providers sp
    cross join lateral public.listing_completion(sp.id) c
    where not coalesce(sp.is_demo, false)
      and coalesce(sp.owner_user_id::text, '') not in (select id from test_users)
      and sp.status::text in ('approved', 'pending_review')
  ),
  rows as (
    select 'approved_incomplete'::text as kind, id as ref_id, name as business_name, category, photos, min_photos, packages, description_ok, since
    from sp where status = 'approved' and not complete
    union all
    select 'in_review', id, name, category, photos, min_photos, packages, description_ok, since
    from sp where status = 'pending_review'
    union all
    select 'claim_stalled', d.id::text, coalesce(nullif(btrim(d.data->>'businessName'), ''), 'Unnamed draft'),
      nullif(btrim(d.data->>'serviceType'), ''), null::int, null::int, null::int, null::boolean, d.link_sent_at
    from public.vendor_listing_drafts d
    where d.origin = 'assisted' and d.link_sent_at is not null and d.claimed_at is null and d.revoked_at is null
      and d.expires_at > now() and d.link_sent_at <= now() - interval '3 days'
  )
  select kind, ref_id, business_name, category, photos, min_photos, packages, description_ok, since,
    greatest(0, extract(day from now() - since))::int
  from rows
  where public.is_admin()
  order by case kind when 'in_review' then 1 when 'approved_incomplete' then 2 else 3 end, since;
$$;
revoke all on function public.admin_listing_recovery() from public, anon;
grant execute on function public.admin_listing_recovery() to authenticated;

-- Nightly snapshot at 12:55 UTC (23:55 AEDT / 22:55 AEST). Pure SQL, no HTTP.
-- Skipped where pg_cron isn't installed (local tests).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'acquisition-snapshot';
    perform cron.schedule('acquisition-snapshot', '55 12 * * *', 'select public.take_acquisition_snapshot()');
  end if;
end $$;

-- First row today, so the dashboard isn't empty until tonight.
select public.take_acquisition_snapshot();
