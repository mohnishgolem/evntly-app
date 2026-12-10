-- Rollback for 20261220090000_launch_offer.sql.
-- Only safe while no discounted payment exists: check first with
--   select count(*) from public.payment_milestones where discount_cents > 0;
-- If any exist, switch the offer off in Admin → Payments instead.

drop function if exists public.claim_launch_offer(uuid, integer, integer, timestamptz);
drop function if exists public.launch_offer_taken();
delete from public.app_settings where key = 'launch_offer_enabled';

alter table public.payment_milestones drop constraint if exists payment_milestones_refund_amounts_check;
alter table public.payment_milestones add constraint payment_milestones_refund_amounts_check
  check (refunded_cents >= 0 and refunded_cents <= amount_cents and reversed_cents >= 0 and reversed_cents <= amount_cents);
alter table public.payment_milestones drop constraint if exists payment_milestones_discount_check;
drop index if exists public.payment_milestones_discount_idx;
alter table public.payment_milestones
  drop column if exists discount_cents,
  drop column if exists discount_reserved_until,
  drop column if exists vendor_topup_status,
  drop column if exists vendor_topup_paid_at,
  drop column if exists vendor_topup_note;

-- Then re-run claim_milestone_payout from 20261217090000_partial_refunds.sql.
