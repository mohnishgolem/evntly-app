-- Evntly: category coverage against the first marketplace milestone
-- (40–50 genuine LIVE vendors, about 3–5 per category; strategy 1 Dec 2026).
-- Read-only. Run with Supabase execute_sql (project pzeosxtdulveuywhmkfe).
--
-- Mirrors src/lib/acquisition/coverage.ts (Admin → Vendor acquisition →
-- Category coverage). Keep the targets and the prospect-category rules in
-- sync with that file.
--
-- LIVE = approved + complete + genuine:
--   complete  = >= 3 portfolio items and >= 1 active package (the original
--               rule; once migration 20261207090000 is applied the admin view
--               uses listing_completion(), which also accepts quote details
--               and per-category photo minimums, so it can be slightly higher)
--   genuine   = not is_demo, and the owner is not a test/internal account
--               (same rules as verified_vendors.sql)
-- Research previews and drafts are pipeline, never inventory.
-- The Founding Vendor programme's 200 places are separate and not counted here.

with targets(category, min_n, target_n, max_n, birthday) as (
  values
    ('photographer', 3, 5, 5, true),
    ('decorator', 3, 5, 6, true),
    ('cakes_desserts', 3, 5, 6, true),
    ('caterer', 3, 5, 5, true),
    ('dj', 3, 4, 5, true),
    ('event_planner', 3, 4, 5, true),
    ('florist', 3, 4, 5, false),
    ('makeup_artist', 3, 4, 5, false),
    ('celebrant', 3, 3, 5, false),
    ('videographer', 3, 3, 4, false),
    ('mc', 3, 3, 4, false)
),
listings as (
  select
    sp.service_type::text as category,
    sp.status::text as status,
    (
      (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) >= 3
      and exists (select 1 from public.vendor_packages vp where vp.provider_id = sp.id and vp.active)
    ) as complete
  from public.service_providers sp
  left join public.users u on u.id::text = sp.owner_user_id::text
  left join agent_read.auth_users au on au.id::text = sp.owner_user_id::text
  where not coalesce(sp.is_demo, false)
    and sp.status in ('draft', 'pending_review', 'approved')
    and not (
      coalesce(u.role, '') = 'admin'
      or split_part(lower(coalesce(u.email, '')), '@', 2) = 'evntlyapp.com'
      or coalesce(sp.name, '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
      or split_part(lower(coalesce(u.email, '')), '@', 1) ~ '\+(qa|test)'
      or coalesce(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name', '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
      or coalesce(sp.owner_user_id::text, '') in ('75ff584a-0dc5-41cc-b69e-566f4bd731fa')
    )
),
prospects as (
  select
    case
      when lower(trim(category)) in (select category from targets) then lower(trim(category))
      when category ~* 'photo ?booth' then null
      when category ~* 'cake|dessert|baker|cookie|cupcake' then 'cakes_desserts'
      when category ~* 'florist' then 'florist'
      when category ~* 'decor|stylist|balloon|backdrop|hire|kids party setup' then 'decorator'
      when category ~* 'floral|flower' then 'florist'
      when category ~* 'cater|food|grazing' then 'caterer'
      when category ~* 'celebrant' then 'celebrant'
      when category ~* 'make ?up|hair' then 'makeup_artist'
      when category ~* 'planner|coordinat' then 'event_planner'
      when category ~* 'video' then 'videographer'
      when category ~* 'photo' then 'photographer'
      when category ~* '\mmc\M' then 'mc'
      when category ~* '\mdj\M|music|entertain' then 'dj'
    end as category,
    stage::text as stage
  from public.vendor_prospects
  where not coalesce(do_not_contact, false)
)
select
  t.category,
  t.birthday as kids_birthday_category,
  count(*) filter (where l.status = 'approved' and l.complete) as live,
  t.min_n || '–' || t.max_n || ' (aim ' || t.target_n || ')' as target,
  count(*) filter (where l.status = 'approved' and not l.complete) as approved_incomplete,
  count(*) filter (where l.status = 'pending_review') as in_review,
  count(*) filter (where l.status = 'draft') as drafts,
  (select count(*) from prospects p where p.category = t.category and p.stage = 'interested') as interested,
  (select count(*) from prospects p where p.category = t.category and p.stage in ('contacted', 'replied')) as contacted,
  (select count(*) from prospects p where p.category = t.category and p.stage in ('discovered', 'verified')) as researched,
  case
    when count(*) filter (where l.status = 'approved' and l.complete) >= t.max_n then 'full'
    when count(*) filter (where l.status = 'approved' and l.complete) >= t.target_n then 'covered'
    when count(*) filter (where l.status = 'approved' and l.complete) >= t.min_n then 'thin'
    else 'gap'
  end as status
from targets t
left join listings l on l.category = t.category
group by t.category, t.birthday, t.min_n, t.target_n, t.max_n
order by
  (count(*) filter (where l.status = 'approved' and l.complete) >= t.max_n),
  greatest(0, t.target_n - count(*) filter (where l.status = 'approved' and l.complete)) desc,
  t.birthday desc,
  t.category;
