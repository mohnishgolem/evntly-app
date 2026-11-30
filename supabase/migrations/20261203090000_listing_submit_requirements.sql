-- Save first, paperwork before review (workstream B, PR 4). Local only until
-- Sai applies it.
--
-- A vendor's listing can now be SAVED (as a private draft) before they give
-- their ABN, so the claim is three screens: review, sign in, confirm & save.
-- The ABN moves to the finish page, and the database makes sure nothing can
-- be submitted or approved without it:
--
-- 1. is_valid_abn(): the ATO check-digit rule, the same as src/lib/abn.ts.
-- 2. listing_submit_blockers(): what a listing still needs before review
--    (abn, agreement, photos, package), for the app and the gates below.
-- 3. submit_listing_for_review(): unchanged behaviour plus ABN and the
--    Vendor Service Agreement (current version) before 'pending_review'.
-- 4. Approval gate: no listing becomes 'approved' without a valid ABN and
--    the owner's current Vendor Service Agreement. It sits beside, and does
--    not replace, the completeness gate (20261119090000) and the claim
--    ownership gate (enforce_claim_ownership_on_approval, 20261201090000).
--    Checked when a listing becomes approved (insert or status change), or
--    an approved listing's owner or ABN changes (an ABN can't be removed
--    from a live listing). Other updates to live listings are untouched.
--    Sample (is_demo) listings are exempt, as for completeness.
--
-- The agreement itself is still required to CREATE a listing (legal
-- enforcement trigger, 20261029090100): the claim's last screen asks for it
-- with one tick-box. Checking it again here covers a new agreement version.
--
-- Before applying in production, check no listing waiting for review lacks
-- an ABN (it would need one before approval):
--   select id, name, status from public.service_providers
--   where status in ('draft', 'pending_review') and abn is null and not is_demo;
--
-- Rollback: supabase/rollbacks/20261203090000_listing_submit_requirements.down.sql

-- 1 ---------------------------------------------------------------------------
create or replace function public.is_valid_abn(p_abn text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select coalesce(p_abn ~ '^[0-9]{11}$' and (
    (substr(p_abn, 1, 1)::int - 1) * 10
    + substr(p_abn, 2, 1)::int * 1  + substr(p_abn, 3, 1)::int * 3  + substr(p_abn, 4, 1)::int * 5
    + substr(p_abn, 5, 1)::int * 7  + substr(p_abn, 6, 1)::int * 9  + substr(p_abn, 7, 1)::int * 11
    + substr(p_abn, 8, 1)::int * 13 + substr(p_abn, 9, 1)::int * 15 + substr(p_abn, 10, 1)::int * 17
    + substr(p_abn, 11, 1)::int * 19
  ) % 89 = 0, false);
$$;

-- 2 ---------------------------------------------------------------------------
create or replace function public.listing_submit_blockers(p_provider_id text)
returns text[]
language sql
stable
security definer
set search_path to ''
as $$
  select array_remove(array[
    case when not public.is_valid_abn(sp.abn) then 'abn' end,
    case when sp.owner_user_id is null
           or not public.has_current_legal_acceptance(sp.owner_user_id::text, 'vendor_agreement') then 'agreement' end,
    case when c.photos < 3 then 'photos' end,
    case when c.packages < 1 and not c.complete then 'package' end
  ], null)
  from public.service_providers sp, public.listing_completion(sp.id) c
  where sp.id = p_provider_id;
$$;
revoke all on function public.listing_submit_blockers(text) from public, anon, authenticated;

-- 3 ---------------------------------------------------------------------------
create or replace function public.submit_listing_for_review(p_provider_id text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := auth.uid();
  sp record;
  c record;
  app_id uuid;
begin
  if uid is null then raise exception 'Log in first.' using errcode = '42501'; end if;

  select id, status, owner_user_id, abn into sp
  from public.service_providers
  where id = p_provider_id
  for update;
  if not found or sp.owner_user_id is distinct from uid then
    raise exception 'Listing not found.' using errcode = 'P0001';
  end if;
  -- Already submitted, live or decided: nothing to do.
  if sp.status <> 'draft' then return sp.status; end if;

  if not public.is_valid_abn(sp.abn) then
    raise exception 'Add your ABN first.' using errcode = 'P0001';
  end if;
  if not public.has_current_legal_acceptance(uid::text, 'vendor_agreement') then
    raise exception 'Accept the Vendor Service Agreement first.' using errcode = 'P0001';
  end if;
  select * into c from public.listing_completion(sp.id);
  if c.photos < 3 then
    raise exception 'Add at least 3 photos of your work first (you have %).', c.photos using errcode = 'P0001';
  end if;
  -- listing_completion(...).complete is the canonical rule (a quote profile can
  -- stand in for the package, feat/quote-profile 20261206, which patches
  -- exactly this line when needed).
  if c.packages < 1 and not c.complete then
    raise exception 'Add at least one package first.' using errcode = 'P0001';
  end if;

  update public.service_providers set status = 'pending_review' where id = sp.id;

  update public.beta_applications
    set status = 'submitted', submitted_at = now(), updated_at = now()
    where user_id = uid and provider_id = sp.id and status = 'started'
    returning id into app_id;

  return case when app_id is null then 'pending_review' else 'founding_submitted' end;
end;
$$;
revoke all on function public.submit_listing_for_review(text) from public, anon;
grant execute on function public.submit_listing_for_review(text) to authenticated;

-- 4 ---------------------------------------------------------------------------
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

drop trigger if exists trg_service_providers_paperwork_gate on public.service_providers;
create trigger trg_service_providers_paperwork_gate
  before insert or update of status, owner_user_id, abn on public.service_providers
  for each row execute function public.enforce_listing_paperwork_on_approval();
