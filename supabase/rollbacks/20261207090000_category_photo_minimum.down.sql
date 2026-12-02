-- Rollback for 20261207090000_category_photo_minimum: back to 3 photos for
-- every category (20261206's rule). The patches are undone first, while
-- c.min_photos still exists. Listings that went live under the 1-photo rule
-- are NOT unpublished (the gate only runs when a status changes to approved).
do $unpatch$
declare
  def text;
begin
  def := pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure);
  if position('c.min_photos' in def) > 0 then
    def := replace(def,
      'if not c.description_ok then' || chr(10)
      || '    raise exception ''Add a description of at least % characters first: it is what customers read before they ask for a quote.'', c.description_min using errcode = ''P0001'';' || chr(10)
      || '  end if;' || chr(10)
      || '  if c.photos < c.min_photos then',
      'if c.photos < 3 then');
    def := replace(def,
      '''Add at least % photo(s) of your work first (you have %).'', c.min_photos, c.photos',
      '''Add at least 3 photos of your work first (you have %).'', c.photos');
    execute def;
  end if;
  if to_regprocedure('public.listing_submit_blockers(text)') is not null then
    def := pg_get_functiondef('public.listing_submit_blockers(text)'::regprocedure);
    if position('c.min_photos' in def) > 0 then
      def := replace(def,
        'case when c.photos < c.min_photos then ''photos'' end,' || chr(10)
        || '    case when not c.description_ok then ''description'' end,',
        'case when c.photos < 3 then ''photos'' end,');
      execute def;
    end if;
  end if;
end;
$unpatch$;

drop function if exists public.listing_completion(text);
create function public.listing_completion(p_provider_id text)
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

drop function if exists public.release_readiness();
drop function if exists public.description_min_for(text);
drop function if exists public.description_required(text);
drop function if exists public.min_photos_for(text);
