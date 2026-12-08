-- Rollback for 20261219090000_abn_optional: an ABN is required again before
-- a listing can be submitted or approved (20261203090000's rule).
--
-- Listings that were submitted or approved without an ABN while it was
-- optional are NOT unpublished: the approval gate only runs when a status
-- changes to approved, or an approved listing's owner or ABN changes. Find
-- them first if you need to contact them:
--   select id, name, status from public.service_providers
--   where status in ('pending_review', 'approved') and abn is null and not is_demo;

do $unpatch$
declare
  def text;
begin
  def := pg_get_functiondef('public.listing_submit_blockers(text)'::regprocedure);
  if position('sp.abn is not null and not public.is_valid_abn(sp.abn)' in def) > 0 then
    execute replace(def, 'case when sp.abn is not null and not public.is_valid_abn(sp.abn) then ''abn'' end,',
                         'case when not public.is_valid_abn(sp.abn) then ''abn'' end,');
  end if;

  def := pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure);
  if position('sp.abn is not null and not public.is_valid_abn(sp.abn)' in def) > 0 then
    def := replace(def, 'if sp.abn is not null and not public.is_valid_abn(sp.abn) then',
                        'if not public.is_valid_abn(sp.abn) then');
    def := replace(def, 'raise exception ''That ABN is not valid. Fix it or remove it first (an ABN is optional).'' using errcode',
                        'raise exception ''Add your ABN first.'' using errcode');
    execute def;
  end if;
end;
$unpatch$;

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
    if not public.is_valid_abn(new.abn) then
      raise exception 'This listing can''t be approved yet: it has no valid ABN.' using errcode = 'P0001';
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
