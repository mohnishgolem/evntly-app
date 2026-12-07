-- Partial refunds (payments Phase 3).
--
-- 1. How much of each payment has been refunded to the customer, and how
--    much of the vendor's payout has been taken back. Both only grow; the
--    app claims a refund by moving refunded_cents from the value it read,
--    so the admin button and Stripe's charge.refunded webhook can't both
--    record (and email about) the same refund.
-- 2. A partly refunded payment that hasn't been released yet can still be
--    released: the vendor receives their share of what's left.
--
-- Rollback: alter table public.payment_milestones drop column refunded_cents, drop column reversed_cents;
--           and re-run claim_milestone_payout from 20261022090000_stripe_milestone_payments.sql.

alter table public.payment_milestones
  add column if not exists refunded_cents integer not null default 0,
  add column if not exists reversed_cents integer not null default 0;

alter table public.payment_milestones drop constraint if exists payment_milestones_refund_amounts_check;
alter table public.payment_milestones add constraint payment_milestones_refund_amounts_check
  check (refunded_cents >= 0 and refunded_cents <= amount_cents and reversed_cents >= 0 and reversed_cents <= amount_cents);

-- Earlier refunds were always full, and reversed the whole payout.
update public.payment_milestones set refunded_cents = amount_cents
  where funding_status = 'refunded' and refunded_cents = 0;
update public.payment_milestones set reversed_cents = coalesce(payout_cents, 0)
  where payout_status = 'reversed' and reversed_cents = 0;

create or replace function public.claim_milestone_payout(p_milestone_id uuid)
returns setof public.payment_milestones language plpgsql security definer set search_path = '' as $$
declare m public.payment_milestones; p public.payment_plans; b public.bookings; a public.stripe_accounts;
begin
  select * into m from public.payment_milestones where id = p_milestone_id for update;
  if not found then return; end if;
  select * into p from public.payment_plans where id = m.plan_id;
  select * into b from public.bookings where id = p.booking_id;
  select * into a from public.stripe_accounts where user_id = p.vendor_user_id;

  if p.status not in ('agreed', 'active') then return; end if;
  if m.funding_status not in ('funded', 'partially_refunded') or m.charge_id is null then return; end if;
  if m.refunded_cents >= m.amount_cents then return; end if;
  if m.payout_status not in ('not_started', 'failed') then return; end if;
  if a.account_id is null or not a.transfers_active then return; end if;
  if m.kind = 'deposit' then
    if b.status not in ('confirmed', 'completed') or m.work_status in ('disputed', 'cancelled') then return; end if;
  elsif m.work_status <> 'approved' then
    return;
  end if;

  update public.payment_milestones set payout_status = 'processing', last_error = null
    where id = m.id returning * into m;
  return next m;
end; $$;
revoke all on function public.claim_milestone_payout(uuid) from public, anon, authenticated;
grant execute on function public.claim_milestone_payout(uuid) to service_role;
