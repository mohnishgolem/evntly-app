-- Claim funnel events (workstream B, PR 1). Local only until Sai applies it.
--
-- 1. funnel_events may record the claim steps: claim_started, auth_completed,
--    ownership_verified, listing_published, profile_enhanced.
-- 2. The database records two of them itself, so every path counts them
--    (claim RPC, admin verify, admin approve, founding decision):
--      ownership_verified  when a draft's ownership_verified_at is first set
--      listing_published   when a listing's status first becomes 'approved'
--    Both carry the draft's random visitor id when there is one (drafts
--    started in the builder), never an account id. A failure to record
--    never blocks the update it measures.
--
-- Rollback: supabase/rollbacks/20261202090000_claim_funnel_events.down.sql

-- 1 ---------------------------------------------------------------------------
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
    -- claim funnel (20261202090000)
    'claim_started', 'auth_completed', 'ownership_verified', 'listing_published', 'profile_enhanced'
  ]::text[])
);

-- 2 ---------------------------------------------------------------------------
create or replace function public.record_draft_ownership_verified()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if old.ownership_verified_at is null and new.ownership_verified_at is not null then
    begin
      insert into public.funnel_events (event, detail, visitor_id)
      values ('ownership_verified', left(coalesce(new.ownership_method, 'unknown'), 40), new.visitor_id);
    exception when others then
      raise warning 'funnel: ownership_verified not recorded: %', sqlerrm;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.record_draft_ownership_verified() from public, anon, authenticated;

drop trigger if exists vendor_listing_drafts_ownership_verified_funnel on public.vendor_listing_drafts;
create trigger vendor_listing_drafts_ownership_verified_funnel
  after update of ownership_verified_at on public.vendor_listing_drafts
  for each row execute function public.record_draft_ownership_verified();

create or replace function public.record_listing_published()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_draft record;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' and not coalesce(new.is_demo, false) then
    begin
      select d.origin, d.visitor_id into v_draft
      from public.vendor_listing_drafts d
      where d.provider_id::text = new.id::text
      order by d.claimed_at desc nulls last
      limit 1;
      insert into public.funnel_events (event, detail, visitor_id)
      values ('listing_published', coalesce(v_draft.origin, 'direct'), v_draft.visitor_id);
    exception when others then
      raise warning 'funnel: listing_published not recorded: %', sqlerrm;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.record_listing_published() from public, anon, authenticated;

drop trigger if exists service_providers_published_funnel on public.service_providers;
create trigger service_providers_published_funnel
  after update of status on public.service_providers
  for each row execute function public.record_listing_published();
