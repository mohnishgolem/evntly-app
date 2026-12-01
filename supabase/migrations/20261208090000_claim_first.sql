-- Claim-first onboarding (Sai's decisions, 1 Dec 2026):
--
-- 1. One quality photo is enough to submit a listing for review, in every
--    category. We still recommend more (the app says how many by category);
--    reviewers approve on quality, and the manual review and the ownership
--    gate are unchanged.
-- 2. A revoked claim can no longer be resumed, linked to a new listing or
--    block a new claim on the same account (found in real-phone testing).
-- 3. Funnel steps for the claim-first journey. Recorded server-side, never
--    with codes, claim tokens, emails or ABNs in them.
--
-- Safe to re-run. Rollback: supabase/rollbacks/20261208090000_claim_first.down.sql

-- 1 ---------------------------------------------------------------------------
create or replace function public.min_photos_for(p_category text)
returns integer
language sql
immutable
set search_path to ''
as $$
  select 1;
$$;
grant execute on function public.min_photos_for(text) to anon, authenticated;

-- 2 ---------------------------------------------------------------------------
drop index if exists public.vendor_listing_drafts_one_open_claim_uq;
create unique index vendor_listing_drafts_one_open_claim_uq
  on public.vendor_listing_drafts (claimed_by) where claimed_at is not null and provider_id is null and revoked_at is null;

create or replace function public.link_claimed_draft_to_listing()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  d uuid;
begin
  -- At most one open (unrevoked) claim per account (unique index), so at most one row.
  update public.vendor_listing_drafts
  set provider_id = new.id, updated_at = now()
  where id = (select x.id from public.vendor_listing_drafts x
              where x.claimed_by = new.owner_user_id and x.claimed_at is not null and x.provider_id is null
                and x.revoked_at is null
              order by x.claimed_at desc limit 1)
    -- Repeated on the row itself: if the sweeper releases it (or an admin
    -- revokes it) while we wait for its lock, Postgres re-checks THESE
    -- against the changed row and skips it.
    and claimed_by = new.owner_user_id and claimed_at is not null and provider_id is null and revoked_at is null
  returning id into d;
  if d is not null then
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action) values (d, new.owner_user_id, 'listing_linked');
  elsif exists (
    -- The same claim was saved as another listing a moment ago (a double tap,
    -- two tabs): refuse this one, so a claim makes exactly one listing. Found
    -- on hosted staging (two simultaneous saves made two listings).
    select 1 from public.vendor_listing_drafts x
    where x.claimed_by = new.owner_user_id and x.provider_id is not null and x.provider_id <> new.id
      and x.revoked_at is null and x.updated_at >= transaction_timestamp() - interval '1 minute'
  ) then
    raise exception 'This listing has just been saved. Open your dashboard to continue.' using errcode = 'P0001';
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

-- 3 ---------------------------------------------------------------------------
alter table public.funnel_events drop constraint if exists funnel_events_event_check;
alter table public.funnel_events add constraint funnel_events_event_check check (
  event = any (array[
    'claim_click', 'signup_view', 'signup_attempt', 'signup_error',
    'account_created', 'email_confirmed', 'listing_started', 'listing_submitted',
    -- vendor journey (20261130090000)
    'vendor_cta', 'calculator_used', 'builder_started', 'builder_step',
    'builder_preview', 'suggestion_used', 'draft_saved', 'draft_link_sent',
    'draft_resumed', 'save_clicked', 'claim_link_opened', 'listing_created',
    'assisted_requested',
    -- claim funnel (20261202100000)
    'claim_started', 'auth_completed', 'ownership_verified', 'listing_published', 'profile_enhanced',
    -- claim-first (20261208090000)
    'claim_reviewed', 'code_requested', 'code_failed', 'claim_saved', 'finish_later',
    'abn_added', 'photo_added', 'photo_failed', 'claim_declined'
  ]::text[])
);

-- 4 ---------------------------------------------------------------------------
-- The marketing choice ticked on the claim page is recorded under its own
-- context (the one tick for documents already uses vendor_onboarding).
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
  if p_granted is null or p_context not in ('signup_google', 'terms_update', 'settings', 'vendor_onboarding') then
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

-- 5 ---------------------------------------------------------------------------
-- A vendor with an expired invitation can ask for a new link from the claim
-- page (logged, at most once a day per invitation; the team reissues it).
alter table public.vendor_listing_draft_events drop constraint if exists vendor_listing_draft_events_action_check;
alter table public.vendor_listing_draft_events add constraint vendor_listing_draft_events_action_check check (action in (
    'prepared', 'edited', 'link_issued', 'link_revoked', 'link_opened', 'claimed', 'claim_resumed',
    'claim_released', 'listing_linked', 'code_sent', 'code_failed', 'code_replaced', 'ownership_verified', 'ownership_rejected', 'removal_requested', 'link_requested'
));

-- 6 ---------------------------------------------------------------------------
-- The deploy gate (scripts/release/check-db-ready.mjs) asks for this one too.
do $readiness$
declare
  def text;
begin
  def := pg_get_functiondef('public.release_readiness()'::regprocedure);
  if position('20261208090000_claim_first' in def) = 0 then
    def := replace(def,
      '  );' || chr(10) || '$function$',
      '    ,' || chr(10)
      || '    ''20261208090000_claim_first'',' || chr(10)
      || '      public.min_photos_for(''photographer'') = 1' || chr(10)
      || '      and exists (select 1 from pg_catalog.pg_indexes where indexname = ''vendor_listing_drafts_one_open_claim_uq''' || chr(10)
      || '                  and indexdef like ''%revoked_at IS NULL%'')' || chr(10)
      || '  );' || chr(10) || '$function$');
    if position('20261208090000_claim_first' in def) = 0 then
      raise exception 'release_readiness() has an unexpected shape; not patched';
    end if;
    execute def;
  end if;
end;
$readiness$;
