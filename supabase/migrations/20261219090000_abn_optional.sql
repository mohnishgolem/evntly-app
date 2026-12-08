-- The ABN becomes optional (vendor feedback to Sai, 8 Dec 2026: asking for
-- an ABN up front puts vendors off).
--
-- NOT APPLIED. Needs Sai's approval. Depends on 20261203090000
-- (listing_submit_requirements); refuses to run without it.
--
-- Before: no listing could be submitted for review or approved without a
-- valid ABN (20261203090000). After: a listing with NO ABN can be submitted
-- and approved. An ABN that IS entered must still pass the ATO check digits,
-- at submit and at approval, and the 11-digit shape check on the column
-- (service_providers_abn_format, 20261019120000) is unchanged. The Vendor
-- Service Agreement, photo, description and package rules are unchanged.
--
--   1. listing_submit_blockers(): 'abn' only for an invalid ABN.
--   2. submit_listing_for_review(): the same. Patched in place, in whichever
--      version is installed (20261206 and 20261207 patch it the same way),
--      so their changes stay.
--   3. enforce_listing_paperwork_on_approval(): same; a live listing may
--      now remove its ABN, but not change it to an invalid one.
--
-- Re-runnable. No data changes.
--
-- Rollback: supabase/rollbacks/20261219090000_abn_optional.down.sql

do $check$
begin
  if to_regprocedure('public.listing_submit_blockers(text)') is null
     or to_regprocedure('public.enforce_listing_paperwork_on_approval()') is null then
    raise exception 'Apply 20261203090000_listing_submit_requirements first.';
  end if;
end;
$check$;

-- 1 and 2 ---------------------------------------------------------------------
do $patch$
declare
  def text;
begin
  def := pg_get_functiondef('public.listing_submit_blockers(text)'::regprocedure);
  if position('sp.abn is not null and not public.is_valid_abn(sp.abn)' in def) = 0 then
    if position('case when not public.is_valid_abn(sp.abn) then ''abn'' end,' in def) = 0 then
      raise exception 'listing_submit_blockers: ABN check not found; update 20261219 to match the installed version';
    end if;
    execute replace(def, 'case when not public.is_valid_abn(sp.abn) then ''abn'' end,',
                         'case when sp.abn is not null and not public.is_valid_abn(sp.abn) then ''abn'' end,');
  end if;

  def := pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure);
  if position('sp.abn is not null and not public.is_valid_abn(sp.abn)' in def) = 0 then
    if position('if not public.is_valid_abn(sp.abn) then' in def) = 0
       or position('raise exception ''Add your ABN first.'' using errcode' in def) = 0 then
      raise exception 'submit_listing_for_review: ABN check not found; update 20261219 to match the installed version';
    end if;
    def := replace(def, 'if not public.is_valid_abn(sp.abn) then',
                        'if sp.abn is not null and not public.is_valid_abn(sp.abn) then');
    def := replace(def, 'raise exception ''Add your ABN first.'' using errcode',
                        'raise exception ''That ABN is not valid. Fix it or remove it first (an ABN is optional).'' using errcode');
    execute def;
  end if;
end;
$patch$;

-- 3 ---------------------------------------------------------------------------
-- 20261203's function, with only the ABN check changed.
create or replace function public.enforce_listing_paperwork_on_approval()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.status = 'approved'
     and not coalesce(new.is_demo, false)
     and (tg_op = 'INSERT'
          or old.status is distinct from 'approved'
          or old.owner_user_id is distinct from new.owner_user_id
          or old.abn is distinct from new.abn) then
    if new.abn is not null and not public.is_valid_abn(new.abn) then
      raise exception 'This listing can''t be approved yet: its ABN is not valid.' using errcode = 'P0001';
    end if;
    if new.owner_user_id is null
       or not public.has_current_legal_acceptance(new.owner_user_id::text, 'vendor_agreement') then
      raise exception 'This listing can''t be approved yet: the owner hasn''t accepted the current Vendor Service Agreement.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_listing_paperwork_on_approval() from public, anon, authenticated;
