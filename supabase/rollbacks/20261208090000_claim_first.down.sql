-- Rollback for 20261208090000_claim_first. Listings submitted or approved
-- with one photo stay as they are (the gate only runs on a status change).
-- Funnel rows with the new event names are moved to archive tables first
-- (the old constraint can't be restored while they're there).

create or replace function public.min_photos_for(p_category text)
returns integer
language sql
immutable
set search_path to ''
as $$
  select case when p_category in ('dj', 'mc', 'celebrant', 'event_planner') then 1 else 3 end;
$$;

-- The old index counts cancelled claims too. If an account has a cancelled
-- claim AND a newer open one, the old index can't be built; keep the new one
-- then (it is stricter about open claims and the old code never revokes).
do $$
begin
  if exists (
    select claimed_by from public.vendor_listing_drafts
    where claimed_at is not null and provider_id is null
    group by claimed_by having count(*) > 1
  ) then
    raise notice 'Keeping vendor_listing_drafts_one_open_claim_uq (cancelled + open claims on one account).';
  else
    drop index if exists public.vendor_listing_drafts_one_open_claim_uq;
    create unique index vendor_listing_drafts_one_open_claim_uq
      on public.vendor_listing_drafts (claimed_by) where claimed_at is not null and provider_id is null;
  end if;
end $$;

create or replace function public.link_claimed_draft_to_listing()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  d uuid;
begin
  update public.vendor_listing_drafts
  set provider_id = new.id, updated_at = now()
  where id = (select x.id from public.vendor_listing_drafts x
              where x.claimed_by = new.owner_user_id and x.claimed_at is not null and x.provider_id is null
              order by x.claimed_at desc limit 1)
    and claimed_by = new.owner_user_id and claimed_at is not null and provider_id is null
  returning id into d;
  if d is not null then
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action) values (d, new.owner_user_id, 'listing_linked');
  elsif exists (
    select 1 from public.vendor_listing_draft_events e
    where e.action = 'claim_released' and e.note = 'stale reservation: claimant ' || new.owner_user_id::text
      and e.created_at >= transaction_timestamp() - interval '1 minute'
  ) then
    raise exception 'Your claim on this listing expired while saving. Open the link again to continue.' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
revoke all on function public.link_claimed_draft_to_listing() from public, anon, authenticated;

-- Marketing choices recorded from the claim page stay (they are real consents).
create or replace function public.set_marketing_consent(p_granted boolean, p_context text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not logged in';
  end if;
  if p_granted is null or p_context not in ('signup_google', 'terms_update', 'settings') then
    raise exception 'Invalid request';
  end if;
  insert into public.legal_consents (user_id, document, version, status, context)
  select auth.uid()::text, 'marketing_emails', v.version,
         case when p_granted then 'granted' else 'withdrawn' end, p_context
  from public.legal_document_versions v where v.document = 'marketing_emails';
end;
$$;
revoke execute on function public.set_marketing_consent(boolean, text) from public, anon;
grant execute on function public.set_marketing_consent(boolean, text) to authenticated;

-- Rows the old constraints don't allow are MOVED to private archive tables
-- (not lost), so pilot reporting history survives a rollback. Re-applying the
-- migration doesn't need them back; restore by hand if wanted:
--   insert into public.funnel_events select * from archive.claim_first_funnel_events;
create schema if not exists archive;
revoke all on schema archive from public, anon, authenticated;
create table if not exists archive.claim_first_draft_events as select * from public.vendor_listing_draft_events with no data;
create table if not exists archive.claim_first_funnel_events as select * from public.funnel_events with no data;
revoke all on archive.claim_first_draft_events, archive.claim_first_funnel_events from public, anon, authenticated;

with moved as (delete from public.vendor_listing_draft_events where action = 'link_requested' returning *)
insert into archive.claim_first_draft_events select * from moved;
alter table public.vendor_listing_draft_events drop constraint if exists vendor_listing_draft_events_action_check;
alter table public.vendor_listing_draft_events add constraint vendor_listing_draft_events_action_check check (action in (
    'prepared', 'edited', 'link_issued', 'link_revoked', 'link_opened', 'claimed', 'claim_resumed',
    'claim_released', 'listing_linked', 'code_sent', 'code_failed', 'code_replaced', 'ownership_verified', 'ownership_rejected', 'removal_requested'
));

with moved as (
  delete from public.funnel_events where event in ('claim_reviewed', 'code_requested', 'code_failed', 'claim_saved', 'finish_later', 'abn_added', 'photo_added', 'photo_failed', 'claim_declined')
  returning *
)
insert into archive.claim_first_funnel_events select * from moved;
alter table public.funnel_events drop constraint if exists funnel_events_event_check;
alter table public.funnel_events add constraint funnel_events_event_check check (
  event = any (array[
    'claim_click', 'signup_view', 'signup_attempt', 'signup_error',
    'account_created', 'email_confirmed', 'listing_started', 'listing_submitted',
    'vendor_cta', 'calculator_used', 'builder_started', 'builder_step',
    'builder_preview', 'suggestion_used', 'draft_saved', 'draft_link_sent',
    'draft_resumed', 'save_clicked', 'claim_link_opened', 'listing_created',
    'assisted_requested',
    'claim_started', 'auth_completed', 'ownership_verified', 'listing_published', 'profile_enhanced'
  ]::text[])
);

do $readiness$
declare
  def text;
begin
  def := pg_get_functiondef('public.release_readiness()'::regprocedure);
  if position('20261208090000_claim_first' in def) > 0 then
    def := regexp_replace(def, E'    ,\\n    ''20261208090000_claim_first'',.*?revoked_at IS NULL%''\\)\\n', E'\n', 's');
    execute def;
  end if;
end;
$readiness$;
