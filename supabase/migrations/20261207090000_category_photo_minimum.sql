-- Per-category photo minimum (approved by Sai, 1 Dec 2026).
--
-- NOT APPLIED. Needs Sai's approval. Depends on 20261206090000 (quote profile).
--
--   Visual work (photographer, videographer, florist, decorator, makeup
--   artist, cakes & desserts, caterer, venue, and anything else): 3 photos or
--   clips of their own work, unchanged.
--   Service-led (dj, mc, celebrant, event_planner): 1 photo (them at work,
--   their setup or a clear headshot) PLUS a description of 150+ characters.
--
-- One rule, as before: listing_completion() now also returns min_photos and
-- description_ok, and `complete` uses them. submit_listing_for_review and
-- listing_submit_blockers (B4, if installed) have their hard-coded "3 photos"
-- check patched to use c.min_photos, plus a description check, in whichever
-- version is installed. The approval gate already uses c.complete.
-- Nobody becomes newly incomplete in production: on 30 Nov no service-led
-- listing had a description under 150 characters.
--
-- Rollback: supabase/rollbacks/20261207090000_category_photo_minimum.down.sql

create or replace function public.min_photos_for(p_category text)
returns integer
language sql
immutable
set search_path to ''
as $$
  select case when p_category in ('dj', 'mc', 'celebrant', 'event_planner') then 1 else 3 end;
$$;
grant execute on function public.min_photos_for(text) to anon, authenticated;

create or replace function public.description_required(p_category text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select p_category in ('dj', 'mc', 'celebrant', 'event_planner');
$$;
grant execute on function public.description_required(text) to anon, authenticated;

-- New output columns, so the function is recreated (its callers don't change:
-- they read c.photos, c.packages, c.complete, and now c.min_photos).
drop function if exists public.listing_completion(text);
create function public.listing_completion(p_provider_id text)
returns table (photos integer, packages integer, complete boolean, min_photos integer, description_ok boolean)
language sql
stable
security definer
set search_path to ''
as $$
  -- Always exactly one row, never null.
  with sp as (select service_type, pricing_model, quote_services, quote_needs, quote_reply_hours, bio
              from public.service_providers where id = p_provider_id),
       r as (select public.min_photos_for((select service_type from sp)) as min_photos,
                    (not coalesce(public.description_required((select service_type from sp)), false)
                     or char_length(btrim(coalesce((select bio from sp), ''))) >= 150) as description_ok)
  select p.n, k.n,
    coalesce(p.n >= r.min_photos and r.description_ok and (k.n >= 1 or exists (
      select 1 from sp
      where sp.pricing_model = 'quote'
        and public.quote_profile_complete(sp.quote_services, sp.quote_needs, sp.quote_reply_hours))), false),
    r.min_photos,
    coalesce(r.description_ok, true)
  from (select count(*)::int as n from public.portfolio_items where provider_id = p_provider_id) p,
       (select count(*)::int as n from public.vendor_packages where provider_id = p_provider_id and active) k,
       r;
$$;
revoke all on function public.listing_completion(text) from public, anon, authenticated;

-- Patch the hard-coded photo checks in whichever versions are installed.
do $patch$
declare
  def text;
begin
  -- submit_listing_for_review (19 Nov original or B4's 20261203 version)
  def := pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure);
  if position('c.min_photos' in def) = 0 then
    if position('if c.photos < 3 then' in def) = 0
       or position('''Add at least 3 photos of your work first (you have %).'', c.photos' in def) = 0 then
      raise exception 'submit_listing_for_review: photo check not found; update 20261207 to match the installed version';
    end if;
    def := replace(def, 'if c.photos < 3 then',
      'if not c.description_ok then' || chr(10)
      || '    raise exception ''Add a description of at least 150 characters first: customers choose a DJ, MC, celebrant or planner on how they run the day.'' using errcode = ''P0001'';' || chr(10)
      || '  end if;' || chr(10)
      || '  if c.photos < c.min_photos then');
    def := replace(def, '''Add at least 3 photos of your work first (you have %).'', c.photos',
                        '''Add at least % photo(s) of your work first (you have %).'', c.min_photos, c.photos');
    execute def;
  end if;

  -- listing_submit_blockers (B4's 20261203, only if installed)
  if to_regprocedure('public.listing_submit_blockers(text)') is not null then
    def := pg_get_functiondef('public.listing_submit_blockers(text)'::regprocedure);
    if position('c.min_photos' in def) = 0 then
      if position('case when c.photos < 3 then ''photos'' end,' in def) = 0 then
        raise exception 'listing_submit_blockers: photo check not found; update 20261207 to match the installed version';
      end if;
      execute replace(def, 'case when c.photos < 3 then ''photos'' end,',
        'case when c.photos < c.min_photos then ''photos'' end,' || chr(10)
        || '    case when not c.description_ok then ''description'' end,');
    end if;
  end if;
end;
$patch$;
