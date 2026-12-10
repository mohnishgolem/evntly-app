-- Rollback for 20261220090000_launch_offer.sql.
-- Only safe while no discounted payment exists: check first with
--   select count(*) from public.payment_milestones where discount_cents > 0;
-- If any exist, switch the offer off in Admin → Payments instead.

drop function if exists public.claim_launch_offer(uuid, integer, integer, timestamptz);
drop function if exists public.launch_offer_taken();
delete from public.app_settings where key = 'launch_offer_enabled';

alter table public.payment_milestones drop constraint if exists payment_milestones_refund_amounts_check;
-- Put back the earlier constraint after the columns go (it doesn't reference them).
alter table public.payment_milestones add constraint payment_milestones_refund_amounts_check
  check (refunded_cents >= 0 and refunded_cents <= amount_cents and reversed_cents >= 0 and reversed_cents <= amount_cents);
alter table public.payment_milestones drop constraint if exists payment_milestones_discount_check;
drop index if exists public.payment_milestones_discount_idx;
alter table public.payment_milestones
  drop column if exists discount_cents,
  drop column if exists discount_reserved_until,
  drop column if exists vendor_topup_status,
  drop column if exists vendor_topup_paid_at;

-- The previous claim_milestone_payout (from 20261217090000_partial_refunds.sql),
-- which doesn't read discount_cents.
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
