-- Live Vendors fix: pipeline counts (interested, contacted, researched)
-- leave out prospects who have since registered (account with the same
-- email) or claimed a draft prepared for them. Prospect stages stop at
-- 'interested' by design, so without this the 51 "interested" on 7 Dec
-- included 11 registered vendors, 3 of them live.
-- Same function signature; callers unchanged. Re-takes today's snapshot.
-- Rollback: supabase/rollbacks/20261213090000_coverage_exclude_registered.down.sql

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
  -- Pipeline only: a prospect who has since made an account (same email) or
  -- claimed a draft prepared for them is a vendor now, counted in the
  -- listing columns, not as interested/contacted/researched.
  prospects as (
    select public.acquisition_prospect_category(p.category) as category, p.stage::text as stage
    from public.vendor_prospects p
    where not coalesce(p.do_not_contact, false)
      and not exists (
        select 1 from public.users u
        where nullif(btrim(p.email), '') is not null and lower(u.email) = lower(btrim(p.email))
      )
      and not exists (
        select 1 from public.vendor_listing_drafts d
        where d.prospect_id = p.id and d.claimed_at is not null
      )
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

select public.take_acquisition_snapshot();
