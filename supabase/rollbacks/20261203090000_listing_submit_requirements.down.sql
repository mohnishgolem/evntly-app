-- Rollback for 20261203090000_listing_submit_requirements.
-- Removes the approval paperwork gate and restores submit_listing_for_review
-- as in 20261119090000 (photos + package only). Listings saved without an
-- ABN stay as drafts; with the app flag off they can't be created any more.
drop trigger if exists trg_service_providers_paperwork_gate on public.service_providers;
drop function if exists public.enforce_listing_paperwork_on_approval();
drop function if exists public.listing_submit_blockers(text);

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

  select id, status, owner_user_id into sp
  from public.service_providers
  where id = p_provider_id
  for update;
  if not found or sp.owner_user_id is distinct from uid then
    raise exception 'Listing not found.' using errcode = 'P0001';
  end if;
  -- Already submitted, live or decided: nothing to do.
  if sp.status <> 'draft' then return sp.status; end if;

  select * into c from public.listing_completion(sp.id);
  if c.photos < 3 then
    raise exception 'Add at least 3 photos of your work first (you have %).', c.photos using errcode = 'P0001';
  end if;
  if c.packages < 1 then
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

drop function if exists public.is_valid_abn(text);
