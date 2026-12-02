-- Quote profile: quote-priced vendors can be complete without a package
-- (approved by Sai, 1 Dec 2026). Photos stay at 3.
--
-- NOT APPLIED. Needs Sai's approval. Independent of 20261201–20261205.
-- App flag LISTING_QUOTE_PROFILE stays OFF until this is applied and
-- verified; with it off nothing changes for vendors (the form is hidden),
-- but the database rule below already accepts a complete quote profile.
--
-- Rule (listing_completion, used by submit_listing_for_review and the
-- approval gate, both unchanged):
--   complete = 3+ photos AND (1+ active package
--                             OR (pricing_model = 'quote' AND quote profile complete))
--   quote profile complete = 3+ services, what they need to know to quote
--                            (10+ characters), and a reply time (1–168 hours).
--   The optional typical price range is the vendor's own figure, never
--   filled in by us, and NOT public until Sai decides (no select grant).
--
-- Price display (approved by Sai, 1 Dec 2026): a quote-priced vendor chooses
-- what customers see: 'quote' (request a custom quote, the default),
-- 'from' (a starting price), 'range' (an estimated range) or 'packages'.
-- Public figures live in public columns on the listing; the private range
-- stays in its owner-only table and is copied to the public columns ONLY
-- when the vendor explicitly publishes it. Nothing private is published by
-- this migration.
--
-- Funnels (admin_verified_vendor_funnel, admin_vendor_journey_funnel) count
-- "completed" with the same rule from here on.
--
-- Rollback: supabase/rollbacks/20261206090000_quote_profile.down.sql

-- Up to 12 services, each 2–60 characters (a check can't use a subquery).
create or replace function public.quote_services_valid(v text[])
returns boolean
language sql
immutable
set search_path to ''
as $$
  select v is null or (cardinality(v) <= 12 and array_position(v, null) is null
    and coalesce((select bool_and(char_length(btrim(s)) between 2 and 60) from unnest(v) s), true));
$$;

alter table public.service_providers
  add column if not exists quote_services text[] check (public.quote_services_valid(quote_services)),
  add column if not exists quote_needs text check (quote_needs is null or char_length(quote_needs) <= 300),
  add column if not exists quote_reply_hours integer check (quote_reply_hours is null or quote_reply_hours between 1 and 168);

-- What customers see (quote-priced listings). Public by design.
alter table public.service_providers
  add column if not exists price_display text check (price_display in ('quote', 'from', 'range', 'packages')),
  add column if not exists price_from integer check (price_from is null or price_from between 1 and 1000000),
  add column if not exists public_range_min integer check (public_range_min is null or public_range_min between 1 and 1000000),
  add column if not exists public_range_max integer check (public_range_max is null or public_range_max between 1 and 1000000);
alter table public.service_providers drop constraint if exists service_providers_price_display_fields;
alter table public.service_providers add constraint service_providers_price_display_fields check (
  (price_from is null or price_display = 'from')
  and ((public_range_min is null and public_range_max is null)
       or (price_display = 'range' and public_range_min is not null and public_range_max is not null and public_range_min <= public_range_max))
);

-- The optional private price range lives in its own table, not on the listing row,
-- so it stays private whatever column grants the listing has: RLS on, no
-- policies, no grants. Only my_quote_profile / save_quote_profile (owner
-- checked) read or write it.
create table if not exists public.service_provider_quote_ranges (
  provider_id text primary key references public.service_providers (id) on delete cascade,
  range_min integer check (range_min is null or range_min between 1 and 1000000),
  range_max integer check (range_max is null or range_max between 1 and 1000000),
  updated_at timestamptz not null default now(),
  constraint service_provider_quote_ranges_order check (range_min is null or range_max is null or range_min <= range_max)
);
alter table public.service_provider_quote_ranges enable row level security;
revoke all on public.service_provider_quote_ranges from public, anon, authenticated;

-- Public listing content (like the other listing columns). The range is not (own table).
grant select (quote_services, quote_needs, quote_reply_hours, price_display, price_from, public_range_min, public_range_max)
  on public.service_providers to anon, authenticated;

create or replace function public.quote_profile_complete(p_services text[], p_needs text, p_reply_hours integer)
returns boolean
language sql
immutable
set search_path to ''
as $$
  -- Never null: a null here would read as "not incomplete" in the approval gate.
  select coalesce(cardinality(p_services), 0) >= 3
     and char_length(btrim(coalesce(p_needs, ''))) >= 10
     and coalesce(p_reply_hours between 1 and 168, false);
$$;
grant execute on function public.quote_profile_complete(text[], text, integer) to anon, authenticated;

-- Same signature as before, so its callers don't change.
create or replace function public.listing_completion(p_provider_id text)
returns table (photos integer, packages integer, complete boolean)
language sql
stable
security definer
set search_path to ''
as $$
  -- Always exactly one row (as before), never null.
  select p.n, k.n,
    coalesce(p.n >= 3 and (k.n >= 1 or exists (
      select 1 from public.service_providers sp
      where sp.id = p_provider_id and sp.pricing_model = 'quote'
        and public.quote_profile_complete(sp.quote_services, sp.quote_needs, sp.quote_reply_hours))), false)
  from (select count(*)::int as n from public.portfolio_items where provider_id = p_provider_id) p,
       (select count(*)::int as n from public.vendor_packages where provider_id = p_provider_id and active) k;
$$;
revoke all on function public.listing_completion(text) from public, anon, authenticated;

-- submit_listing_for_review() checks the package on its own ("Add at least
-- one package first"). Patch THAT check in whichever version is installed
-- (the 19 Nov original or B4's 20261203 version with the ABN/agreement
-- checks), so a complete quote profile counts and nothing else changes.
do $patch$
declare
  def text := pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure);
  old_check constant text := 'if c.packages < 1 then';
  new_check constant text := 'if c.packages < 1 and not c.complete then';
begin
  if position(new_check in def) > 0 then
    return; -- already patched
  end if;
  if position(old_check in def) = 0 then
    raise exception 'submit_listing_for_review: package check not found; update 20261206 to match the installed version';
  end if;
  execute replace(def, old_check, new_check);
end;
$patch$;

-- Owner-only read and write (the range has no select grant).
-- Re-runnable: earlier drafts of this migration had other signatures.
drop function if exists public.my_quote_profile(text);
drop function if exists public.save_quote_profile(text, text[], text, integer, integer, integer);
create or replace function public.my_quote_profile(p_provider_id text)
returns table (services text[], needs text, reply_hours integer, range_min integer, range_max integer,
               display text, price_from integer, range_public boolean)
language sql
stable
security definer
set search_path to ''
as $$
  select sp.quote_services, sp.quote_needs, sp.quote_reply_hours, r.range_min, r.range_max,
         coalesce(sp.price_display, 'quote'), sp.price_from, sp.public_range_min is not null
  from public.service_providers sp
  left join public.service_provider_quote_ranges r on r.provider_id = sp.id
  where sp.id = p_provider_id and sp.owner_user_id = (select auth.uid());
$$;
revoke all on function public.my_quote_profile(text) from public, anon;
grant execute on function public.my_quote_profile(text) to authenticated;

-- p_display: 'quote' | 'from' | 'range' | 'packages'. p_publish_range must be
-- true to show the range: the private range is never published otherwise.
create or replace function public.save_quote_profile(
  p_provider_id text, p_services text[], p_needs text, p_reply_hours integer, p_range_min integer, p_range_max integer,
  p_display text default 'quote', p_price_from integer default null, p_publish_range boolean default false
)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  clean text[];
  d text := coalesce(nullif(p_display, ''), 'quote');
begin
  if d not in ('quote', 'from', 'range', 'packages') then raise exception 'Choose how customers see your price.' using errcode = '22023'; end if;
  if d = 'from' and p_price_from is null then raise exception 'Add your starting price.' using errcode = '22023'; end if;
  if d = 'range' and (not coalesce(p_publish_range, false) or p_range_min is null or p_range_max is null) then
    raise exception 'To show a range, add both figures and confirm you want it shown.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct btrim(s)) filter (where char_length(btrim(s)) between 2 and 60), '{}')
  into clean from unnest(coalesce(p_services, '{}')) s;
  update public.service_providers
  set quote_services = clean[1:12],
      quote_needs = nullif(btrim(coalesce(p_needs, '')), ''),
      quote_reply_hours = p_reply_hours,
      price_display = d,
      price_from = case when d = 'from' then p_price_from end,
      public_range_min = case when d = 'range' then p_range_min end,
      public_range_max = case when d = 'range' then p_range_max end
  where id = p_provider_id and owner_user_id = (select auth.uid());
  if not found then raise exception 'Not your listing.' using errcode = '42501'; end if;
  if p_range_min is null and p_range_max is null then
    delete from public.service_provider_quote_ranges where provider_id = p_provider_id;
  else
    insert into public.service_provider_quote_ranges (provider_id, range_min, range_max)
    values (p_provider_id, p_range_min, p_range_max)
    on conflict (provider_id) do update set range_min = excluded.range_min, range_max = excluded.range_max, updated_at = now();
  end if;
end;
$$;
revoke all on function public.save_quote_profile(text, text[], text, integer, integer, integer, text, integer, boolean) from public, anon;
grant execute on function public.save_quote_profile(text, text[], text, integer, integer, integer, text, integer, boolean) to authenticated;

-- Funnels: "completed" uses the same rule. Re-defined from their latest
-- versions with only the completed filter changed.

create or replace function public.admin_verified_vendor_funnel()
returns table (
  is_test boolean,
  source text,
  accounts integer,
  verified integer,
  listings_created integer,
  approved integer,
  completed integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with vendors as (
    select
      lower(u.email) as email,
      u.created_at,
      au.email_confirmed_at is not null as is_verified,
      sp.id as provider_id,
      sp.status as listing_status,
      coalesce(ba.source, 'unattributed') as source,
      (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
      (select count(*) from public.vendor_packages vp where vp.provider_id = sp.id and vp.active) as packages,
      coalesce((select c.complete from public.listing_completion(sp.id) c), false) as complete,
      (
        u.role = 'admin'
        or coalesce(sp.is_demo, false)
        or split_part(lower(u.email), '@', 2) = 'evntlyapp.com'
        or coalesce(ba.campaign, '') ilike 'qa%'
        or coalesce(sp.name, '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
        or split_part(lower(u.email), '@', 1) ~ '\+(qa|test)'
        or coalesce(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name', '') ~* '(^|[^a-z])(qa|test)([^a-z]|$)'
        or u.id::text in ('75ff584a-0dc5-41cc-b69e-566f4bd731fa') -- "saim", internal test vendor
      ) as is_test
    from public.users u
    join auth.users au on au.id::text = u.id::text
    left join public.service_providers sp on sp.owner_user_id::text = u.id::text
    left join public.beta_applications ba on ba.user_id::text = u.id::text
    where public.is_admin()
      and (u.role = 'vendor' or sp.id is not null or ba.id is not null)
  ),
  one_per_email as (
    select distinct on (is_test, email) *
    from vendors
    order by is_test, email, (listing_status = 'approved') desc nulls last, created_at
  )
  select
    is_test,
    source,
    count(*)::integer,
    count(*) filter (where is_verified)::integer,
    count(*) filter (where provider_id is not null)::integer,
    count(*) filter (where listing_status = 'approved')::integer,
    count(*) filter (where listing_status = 'approved' and complete)::integer
  from one_per_email
  group by is_test, source
  order by is_test, count(*) desc;
$$;
revoke all on function public.admin_verified_vendor_funnel() from public, anon;
grant execute on function public.admin_verified_vendor_funnel() to authenticated;

create or replace function public.admin_vendor_journey_funnel(p_days integer default 30)
returns table (step integer, stage text, people bigint)
language sql
stable
security definer
set search_path to ''
as $$
  with since as (select now() - make_interval(days => least(greatest(p_days, 1), 365)) as t),
  admins as (select u.id::text as id from public.users u where u.role = 'admin'),
  admin_browsers as (
    select distinct v.visitor_id from public.page_views v
    where v.visitor_id is not null and v.user_id::text in (select id from admins)
  ),
  -- Test / internal accounts: same rules as admin_verified_vendor_funnel.
  test_users as (select id from public.internal_test_user_ids() as t(id)),
  views as (
    select distinct v.visitor_id from public.page_views v, since
    where v.kind in ('vendor_landing', 'founding') and v.created_at >= since.t and v.visitor_id is not null
      and v.visitor_id not in (select visitor_id from admin_browsers)
      and (v.user_id is null or v.user_id::text not in (select id from admins))
  ),
  ev as (
    select f.event, f.visitor_id from public.funnel_events f, since
    where f.created_at >= since.t and f.visitor_id is not null
      and f.visitor_id not in (select visitor_id from admin_browsers)
  ),
  drafts as (
    select d.* from public.vendor_listing_drafts d, since
    where d.created_at >= since.t
      and (d.claimed_by is null or d.claimed_by::text not in (select id from test_users))
      -- Drafts started from an admin's browser (our own smoke tests) don't count.
      and (d.visitor_id is null or d.visitor_id not in (select visitor_id from admin_browsers))
  ),
  listings as (
    select sp.id, sp.status,
      (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id) as photos,
      (select count(*) from public.vendor_packages vp where vp.provider_id = sp.id and vp.active) as packages,
      coalesce((select c.complete from public.listing_completion(sp.id) c), false) as complete
    from public.service_providers sp
    where sp.id in (select provider_id from drafts where provider_id is not null)
  ),
  -- A genuine enquiry: a quote request from a real customer (not admin,
  -- team, QA or the vendor themselves) to that listing.
  genuine_enquiries as (
    select distinct q.vendor_id
    from public.quote_requests q
    join public.service_providers sp on sp.id = q.vendor_id
    where q.client_user_id is not null
      and q.client_user_id::text not in (select id from test_users)
      and q.client_user_id::text not in (select id from admins)
      and q.client_user_id::text <> coalesce(sp.owner_user_id::text, '')
      and not coalesce(sp.is_demo, false)
  )
  select * from (values
    (1,  'Visited a vendor page',                (select count(*) from views)),
    (2,  'Tried the scenario calculator',        (select count(distinct visitor_id) from ev where event = 'calculator_used')),
    (3,  'Started building a listing',           (select count(distinct visitor_id) from ev where event = 'builder_started')),
    (4,  'Reached the listing preview',          (select count(distinct visitor_id) from ev where event = 'builder_preview')),
    (5,  'Saved a private draft',                (select count(*) from drafts where origin = 'self')),
    (6,  'Drafts prepared by our team',          (select count(*) from drafts where origin = 'assisted')),
    (7,  'Claim links opened',                   (select count(*) from drafts where origin = 'assisted' and claim_opened_at is not null)),
    (8,  'Verified account saved the draft',     (select count(*) from drafts where claimed_by is not null)),
    (9,  'Listing created',                      (select count(*) from listings)),
    (10, 'Submitted for review',                 (select count(*) from listings where status <> 'draft')),
    (11, 'Approved',                             (select count(*) from listings where status = 'approved')),
    (12, 'Completed (3 photos + package or quote profile)',     (select count(*) from listings where status = 'approved' and complete)),
    (13, 'Received a genuine enquiry',           (select count(*) from listings where status = 'approved' and id in (select vendor_id from genuine_enquiries))),
    -- The success metric across ALL genuine vendors, however they joined.
    (14, 'All approved genuine vendors',         (select count(*) from public.service_providers sp
                                                   where sp.status = 'approved' and not coalesce(sp.is_demo, false)
                                                     and sp.owner_user_id::text not in (select id from test_users))),
    (15, '…of which received a genuine enquiry', (select count(*) from public.service_providers sp
                                                   where sp.status = 'approved' and not coalesce(sp.is_demo, false)
                                                     and sp.owner_user_id::text not in (select id from test_users)
                                                     and sp.id in (select vendor_id from genuine_enquiries)))
  ) as f(step, stage, people)
  where public.is_admin();
$$;
revoke all on function public.admin_vendor_journey_funnel(integer) from public, anon;
grant execute on function public.admin_vendor_journey_funnel(integer) to authenticated;
