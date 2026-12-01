-- Per-category photo minimum (approved by Sai, 1 Dec 2026).
--
-- NOT APPLIED. Needs Sai's approval. Depends on 20261206090000 (quote profile).
--
--   Visual work (photographer, videographer, florist, decorator, makeup
--   artist, cakes & desserts, caterer, venue, and anything else): 3 photos or
--   clips of their own work, unchanged.
--   Service-led (dj, mc, celebrant, event_planner): 1 photo (them at work,
--   their setup or a clear headshot) PLUS a description of 150+ characters.
--   Every other category also needs a description of 80+ characters
--   (approved by Sai, 1 Dec 2026, round 9). The listing builder prepares one
--   from the vendor's own answers for them to confirm or edit, so this is
--   one tap for most vendors.
--
-- One rule, as before: listing_completion() now also returns min_photos,
-- description_ok and description_min, and `complete` uses them. submit_listing_for_review and
-- listing_submit_blockers (B4, if installed) have their hard-coded "3 photos"
-- check patched to use c.min_photos, plus a description check, in whichever
-- version is installed. The approval gate already uses c.complete.
-- Live listings are never unpublished by this (the gate only runs when a
-- status changes to approved). On 1 Dec two approved listings were short
-- (one photographer under 80, one DJ under 150); they stay live and are on
-- the grace-period list for a polite nudge.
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

create or replace function public.description_min_for(p_category text)
returns integer
language sql
immutable
set search_path to ''
as $$
  select case when p_category in ('dj', 'mc', 'celebrant', 'event_planner') then 150 else 80 end;
$$;
grant execute on function public.description_min_for(text) to anon, authenticated;

-- New output columns, so the function is recreated (its callers don't change:
-- they read c.photos, c.packages, c.complete, and now c.min_photos).
drop function if exists public.listing_completion(text);
create function public.listing_completion(p_provider_id text)
returns table (photos integer, packages integer, complete boolean, min_photos integer, description_ok boolean, description_min integer)
language sql
stable
security definer
set search_path to ''
as $$
  -- Always exactly one row, never null.
  with sp as (select service_type, pricing_model, quote_services, quote_needs, quote_reply_hours, bio
              from public.service_providers where id = p_provider_id),
       r as (select public.min_photos_for((select service_type from sp)) as min_photos,
                    public.description_min_for((select service_type from sp)) as description_min,
                    char_length(btrim(coalesce((select bio from sp), ''))) >= public.description_min_for((select service_type from sp)) as description_ok)
  select p.n, k.n,
    coalesce(p.n >= r.min_photos and r.description_ok and (k.n >= 1 or exists (
      select 1 from sp
      where sp.pricing_model = 'quote'
        and public.quote_profile_complete(sp.quote_services, sp.quote_needs, sp.quote_reply_hours))), false),
    r.min_photos,
    coalesce(r.description_ok, false),
    r.description_min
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
      || '    raise exception ''Add a description of at least % characters first: it is what customers read before they ask for a quote.'', c.description_min using errcode = ''P0001'';' || chr(10)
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

-- ── Release readiness (deploy gate) ─────────────────────────────────────────
-- Which of the vendor-acquisition release's 7 migrations are installed, as
-- plain true/false values (no data). The production build calls it
-- (scripts/release/check-db-ready.mjs) and fails if any is false, so Vercel
-- keeps serving the previous deployment instead of an app whose database
-- changes aren't there yet. Each check names an object only that migration
-- (in its final, hardened form) creates.
create or replace function public.release_readiness()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object(
    -- #110 (live since 1 Dec): the app writes its pending_user_id column.
    '20261202090000_vendor_draft_pending_owner',
      exists (select 1 from pg_catalog.pg_attribute where attrelid = 'public.vendor_listing_drafts'::regclass and attname = 'pending_user_id' and not attisdropped),
    '20261201100000_claim_ownership_verification',
      to_regprocedure('public.admin_ownership_action(uuid, uuid, text, text, text)') is not null
      and exists (select 1 from pg_catalog.pg_trigger where tgname = 'trg_service_providers_claim_ownership_gate' and not tgisinternal),
    '20261202100000_claim_funnel_events',
      exists (select 1 from pg_catalog.pg_trigger where tgname = 'vendor_listing_drafts_ownership_verified_funnel' and not tgisinternal)
      and exists (select 1 from pg_catalog.pg_constraint where conname = 'funnel_events_event_check'
                  and pg_catalog.pg_get_constraintdef(oid) like '%claim_link_opened%'),
    '20261203090000_listing_submit_requirements',
      to_regprocedure('public.listing_submit_blockers(text)') is not null
      and exists (select 1 from pg_catalog.pg_trigger where tgname = 'trg_service_providers_paperwork_gate' and not tgisinternal),
    '20261204090000_vendor_discovery',
      to_regclass('public.vendor_research_previews') is not null and to_regclass('public.vendor_recovery_queue') is not null,
    '20261205090000_business_email_verification',
      to_regclass('public.shared_email_domains') is not null
      and exists (select 1 from pg_catalog.pg_proc where proname = 'verify_business_email_code' and pronamespace = 'public'::regnamespace),
    '20261206090000_quote_profile',
      to_regclass('public.service_provider_quote_ranges') is not null
      and exists (select 1 from pg_catalog.pg_attribute where attrelid = 'public.service_providers'::regclass and attname = 'price_display' and not attisdropped),
    '20261207090000_category_photo_minimum',
      to_regprocedure('public.description_min_for(text)') is not null
      and exists (select 1 from pg_catalog.pg_proc where proname = 'listing_completion' and pronamespace = 'public'::regnamespace
                  and 'description_min' = any (proargnames))
  );
$$;
revoke all on function public.release_readiness() from public;
grant execute on function public.release_readiness() to anon, authenticated, service_role;
