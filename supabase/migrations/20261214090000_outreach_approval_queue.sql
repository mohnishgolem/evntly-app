-- Outreach approval queue (vendor acquisition week 2, 7 Dec 2026;
-- docs/vendor-acquisition/week2-approval-queue-design.md).
--
-- Every outreach draft waits in Admin → Approvals for Sai's yes, one at a
-- time. Sending stays manual, in the attended 10am session. Reuses
-- vendor_recovery_queue (20261204090000) instead of adding a second queue.
--
-- * New kinds: reply, claim_nudge, group_follow_up.
-- * Approval columns. approval IS NULL marks the old recovery-pack rows,
--   which keep their earlier behaviour.
-- * The database refuses to mark a draft sent unless it was approved and its
--   pre-send gate isn't FAIL or HELD, and refuses an approval of a FAIL/HELD
--   draft or of a do-not-contact row.
-- * agent_queue_draft(): the ONLY way agents add drafts. Rows always start
--   as 'awaiting'; it can't approve, and the same person + kind + Sydney day
--   isn't drafted twice.
-- * agent_queue_mark_sent(): the attended session records a send, accepted
--   only for approved rows. Neither function is callable by app users.
--
-- Rollback: supabase/rollbacks/20261214090000_outreach_approval_queue.down.sql

alter table public.vendor_recovery_queue drop constraint if exists vendor_recovery_queue_kind_check;
alter table public.vendor_recovery_queue add constraint vendor_recovery_queue_kind_check check (kind in (
  'interested_prospect', 'account_no_listing', 'incomplete_listing', 'reply', 'claim_nudge', 'group_follow_up'
));

alter table public.vendor_recovery_queue
  add column if not exists approval text check (approval is null or approval in ('awaiting', 'approved', 'edited_approved', 'rejected')),
  add column if not exists why text check (why is null or char_length(why) <= 1000),
  add column if not exists drafted_by text check (drafted_by is null or drafted_by ~ '^[a-z0-9-]{2,40}$'),
  add column if not exists gate text check (gate is null or gate in ('PASS', 'WARN', 'FAIL', 'HELD')),
  add column if not exists gate_reasons text check (gate_reasons is null or char_length(gate_reasons) <= 1000),
  add column if not exists gate_checked_at timestamptz,
  add column if not exists approved_by uuid references auth.users (id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists approved_messages text[] check (approved_messages is null or (cardinality(approved_messages) between 1 and 4)),
  add column if not exists reject_reason text check (reject_reason is null or char_length(reject_reason) between 3 and 300),
  add column if not exists sent_channel text check (sent_channel is null or sent_channel in ('ig', 'fb', 'email', 'fb_group'));

create index if not exists vendor_recovery_queue_approval_idx on public.vendor_recovery_queue (approval, priority) where approval is not null;

-- Approval rules, enforced for rows in the approval flow (approval not null).
create or replace function public.vendor_recovery_queue_approval_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.approval is null then
    return new;
  end if;
  if new.approval in ('approved', 'edited_approved') then
    if new.gate in ('FAIL', 'HELD') and new.approval = 'approved' then
      raise exception 'approval_blocked: gate % needs an edit and a fresh check', new.gate;
    end if;
    if new.status = 'held' then
      raise exception 'approval_blocked: held (do not contact)';
    end if;
    if new.approved_by is null or new.approved_at is null or new.approved_messages is null then
      raise exception 'approval_incomplete: approver, time and exact text are required';
    end if;
  end if;
  if new.approval = 'rejected' and new.reject_reason is null then
    raise exception 'approval_incomplete: a reason is required to reject';
  end if;
  if new.message_sent_at is not null
     and (tg_op = 'INSERT' or old.message_sent_at is null)
     and (new.approval not in ('approved', 'edited_approved') or coalesce(new.gate, '') in ('FAIL', 'HELD') or new.status = 'held') then
    raise exception 'send_blocked: only approved drafts that passed the gate can be marked sent';
  end if;
  return new;
end;
$$;
revoke all on function public.vendor_recovery_queue_approval_guard() from public, anon, authenticated;
-- Named to sort after trg_vendor_recovery_queue_dnc: Postgres fires BEFORE
-- triggers alphabetically, so a do-not-contact hold is set before this runs.
drop trigger if exists trg_vendor_recovery_queue_zz_approval on public.vendor_recovery_queue;
create trigger trg_vendor_recovery_queue_zz_approval
  before insert or update on public.vendor_recovery_queue
  for each row execute function public.vendor_recovery_queue_approval_guard();

-- Agents add drafts here, and only here.
create or replace function public.agent_queue_draft(
  p_kind text,
  p_business_name text,
  p_category text,
  p_channel text,
  p_messages text[],
  p_why text,
  p_gate text,
  p_gate_reasons text,
  p_drafted_by text,
  p_prospect_id uuid default null,
  p_permission_class text default '-',
  p_priority integer default 500
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  day text := to_char((now() at time zone 'Australia/Sydney')::date, 'YYYY-MM-DD');
  who text := coalesce(p_prospect_id::text, public.discovery_norm_name(p_business_name));
  key text;
  new_id uuid;
begin
  if p_kind not in ('reply', 'claim_nudge', 'group_follow_up', 'interested_prospect', 'account_no_listing', 'incomplete_listing') then
    raise exception 'bad kind';
  end if;
  if coalesce(cardinality(p_messages), 0) = 0 then
    raise exception 'no messages';
  end if;
  key := left((case when p_prospect_id is null then 'name:' else 'prospect:' end) || who || ':' || p_kind || ':' || day, 205);
  insert into public.vendor_recovery_queue (
    dedupe_key, kind, permission_class, priority, prospect_id, business_name, category, channel,
    messages, why, gate, gate_reasons, gate_checked_at, drafted_by, approval, status
  ) values (
    key, p_kind, coalesce(p_permission_class, '-'), least(greatest(coalesce(p_priority, 500), 0), 10000), p_prospect_id,
    p_business_name, nullif(p_category, ''), nullif(p_channel, ''),
    p_messages, p_why, p_gate, p_gate_reasons, case when p_gate is null then null else now() end, p_drafted_by, 'awaiting', 'open'
  )
  on conflict (dedupe_key) do nothing
  returning id into new_id;
  if new_id is not null then
    insert into public.vendor_discovery_events (queue_id, action, note)
    values (new_id, 'queue_updated', left('drafted by ' || coalesce(p_drafted_by, 'agent') || ' (' || p_kind || ')', 500));
  end if;
  return new_id; -- null when that person already has this kind of draft today
end;
$$;
revoke all on function public.agent_queue_draft(text, text, text, text, text[], text, text, text, text, uuid, text, integer) from public, anon, authenticated;

-- The attended session records a send. Approved rows only (the guard enforces it too).
create or replace function public.agent_queue_mark_sent(p_id uuid, p_channel text, p_at timestamptz default now())
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
begin
  update public.vendor_recovery_queue
  set message_sent_at = coalesce(p_at, now()), sent_channel = p_channel, status = 'sent'
  where id = p_id and approval in ('approved', 'edited_approved') and message_sent_at is null;
  if not found then
    return false;
  end if;
  insert into public.vendor_discovery_events (queue_id, action, note) values (p_id, 'queue_updated', left('sent via ' || coalesce(p_channel, '?'), 500));
  return true;
end;
$$;
revoke all on function public.agent_queue_mark_sent(uuid, text, timestamptz) from public, anon, authenticated;
