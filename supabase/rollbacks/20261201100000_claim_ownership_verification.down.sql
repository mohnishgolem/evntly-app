-- Rollback for 20261201100000_claim_ownership_verification.
--
-- SAFE BY DESIGN: this reverts what the previous app version can't cope with,
-- and KEEPS everything that protects existing claims:
--   kept:     the approval gate, the guard on claimed drafts, the listing
--             link trigger, all ownership columns and decisions, and the
--             audit log (vendor_listing_draft_events);
--   reverted: email-less prepared drafts can no longer be CREATED (new rows
--             need an email again); unclaimed drafts with no email or a
--             published email are revoked (not deleted, history stays); the
--             claim/prepare/code RPCs and the stale-claim sweeper are removed.
--   Claims waiting for a channel code can then only be verified by hand.
-- Listings claimed without email stay unapprovable until verified. To verify
-- one after rolling back (only after confirming with the owner in the
-- business's own thread), in ONE transaction with the service role:
--   begin;
--   select set_config('evntly.ownership_override', '<draft id>', true);
--   update public.vendor_listing_drafts set ownership_verified_at = now(),
--     ownership_verified_by = '<admin user id>', ownership_note = '<how you confirmed it>'
--   where id = '<draft id>';
--   insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
--   values ('<draft id>', '<admin user id>', 'ownership_verified', 'manual override after rollback: <how>');
--   commit;
-- The guard allows null → value once and requires who and a note.
--
-- Find claims still waiting:
--   select provider_id, claimed_by, ownership_method from public.vendor_listing_drafts
--   where origin = 'assisted' and claimed_at is not null and ownership_verified_at is null;

-- Tolerant: a database without pg_cron (or without this job) still rolls back.
do $$
begin
  perform cron.unschedule('release-stale-draft-claims');
exception when others then
  raise notice 'release-stale-draft-claims not unscheduled: %', sqlerrm;
end
$$;
drop function if exists public.release_stale_draft_claims();
drop function if exists public.release_listing_draft(uuid, uuid, text);
drop function if exists public.admin_ownership_action(uuid, uuid, text, text, text);
drop function if exists public.verify_ownership_code(uuid, text);
drop function if exists public.reserve_listing_draft(uuid, uuid, text, text, text);
drop function if exists public.prepare_assisted_draft(text, jsonb, text, text, uuid, uuid, text, timestamptz, timestamptz);

-- Unclaimed drafts the previous app can't handle safely: no email, or a
-- PUBLISHED email (the previous app would treat it as proof of ownership).
update public.vendor_listing_drafts set revoked_at = now(), updated_at = now()
where origin = 'assisted' and claimed_at is null and revoked_at is null
  and (email is null or email_source = 'published');
insert into public.vendor_listing_draft_events (draft_id, action, note)
select id, 'link_revoked', 'rollback of 20261201100000' from public.vendor_listing_drafts
where origin = 'assisted' and claimed_at is null and revoked_at = now();

-- New prepared drafts need an email again. Inserts only (a check
-- constraint, even NOT VALID, would also block verifying existing claims).
create or replace function public.require_email_on_new_assisted_draft()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.origin = 'assisted' and new.email is null then
    raise exception 'Prepared drafts need the owner''s email (claim without email was rolled back).' using errcode = '23514';
  end if;
  -- The previous app's form asked for "the email the owner wants to use".
  if new.origin = 'assisted' and new.email_source is null then new.email_source := 'owner_provided'; end if;
  return new;
end;
$$;
drop trigger if exists trg_vendor_listing_drafts_require_email on public.vendor_listing_drafts;
create trigger trg_vendor_listing_drafts_require_email
  before insert on public.vendor_listing_drafts
  for each row execute function public.require_email_on_new_assisted_draft();
