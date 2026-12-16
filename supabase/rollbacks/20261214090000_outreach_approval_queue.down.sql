-- Rollback for 20261214090000_outreach_approval_queue.
-- Drops the approval flow. Agent-drafted rows (approval not null) are deleted
-- first because their kinds aren't allowed by the old check.
drop function if exists public.agent_queue_mark_sent(uuid, text, timestamptz);
drop function if exists public.agent_queue_draft(text, text, text, text, text[], text, text, text, text, uuid, text, integer);
drop trigger if exists trg_vendor_recovery_queue_zz_approval on public.vendor_recovery_queue;
drop function if exists public.vendor_recovery_queue_approval_guard();
delete from public.vendor_recovery_queue where approval is not null;
drop index if exists public.vendor_recovery_queue_approval_idx;
alter table public.vendor_recovery_queue
  drop column if exists approval, drop column if exists why, drop column if exists drafted_by,
  drop column if exists gate, drop column if exists gate_reasons, drop column if exists gate_checked_at,
  drop column if exists approved_by, drop column if exists approved_at, drop column if exists approved_messages,
  drop column if exists reject_reason, drop column if exists sent_channel;
alter table public.vendor_recovery_queue drop constraint if exists vendor_recovery_queue_kind_check;
alter table public.vendor_recovery_queue add constraint vendor_recovery_queue_kind_check check (kind in ('interested_prospect', 'account_no_listing', 'incomplete_listing'));
