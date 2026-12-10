-- Launch offer: $50 off for the first 10 customers who book through Evntly.
--
-- The customer is charged the payment less the discount. The vendor still
-- gets their full price: Stripe pays them what the customer paid (less any
-- commission), and Evntly pays the discount to the vendor separately, by
-- bank transfer, because Evntly has no Stripe balance to send it from.
-- vendor_topup_status tracks that separate payment:
--   owed      — the customer has paid; Evntly owes the vendor the discount
--   paid      — Sai has sent it and marked it paid
--   cancelled — the payment was refunded before the top-up was sent
--   recover   — refunded after the top-up was sent: ask the vendor for it back
-- Both parties can read these columns (the table's select grant), so the
-- admin's note (e.g. a bank reference) goes only to admin_audit_log.
--
-- A discount is reserved on a milestone when its checkout opens (the
-- checkout lasts 30 minutes) and counts towards the 10 from then on, so the
-- 11th customer is never charged a discounted price. claim_launch_offer
-- takes an advisory lock so two checkouts can't both take the last place.
--
-- Rollback: supabase/rollbacks/20261220090000_launch_offer.down.sql

alter table public.payment_milestones
  add column if not exists discount_cents integer not null default 0,
  add column if not exists discount_reserved_until timestamptz,
  add column if not exists vendor_topup_status text,
  add column if not exists vendor_topup_paid_at timestamptz;

alter table public.payment_milestones drop constraint if exists payment_milestones_discount_check;
alter table public.payment_milestones add constraint payment_milestones_discount_check
  check (
    discount_cents >= 0 and discount_cents < amount_cents
    and (vendor_topup_status is null or vendor_topup_status in ('owed', 'paid', 'cancelled', 'recover'))
  );

-- Refunds are of what the customer actually paid.
alter table public.payment_milestones drop constraint if exists payment_milestones_refund_amounts_check;
alter table public.payment_milestones add constraint payment_milestones_refund_amounts_check
  check (refunded_cents >= 0 and refunded_cents <= amount_cents - discount_cents and reversed_cents >= 0 and reversed_cents <= amount_cents);

create index if not exists payment_milestones_discount_idx on public.payment_milestones (discount_cents)
  where discount_cents > 0;

insert into public.app_settings (key, value) values ('launch_offer_enabled', 'false')
  on conflict (key) do nothing;

/**
 * Reserves the launch discount on a milestone for an open checkout, or
 * clears it. Returns the discount now on the milestone (0 = none). Places
 * taken: payments made with the discount (not refunded) plus checkouts
 * still open with it. One per customer.
 */
create or replace function public.claim_launch_offer(
  p_milestone_id uuid,
  p_amount_cents integer,
  p_cap integer,
  p_until timestamptz
)
returns integer language plpgsql security definer set search_path = '' as $$
declare m public.payment_milestones; v_customer uuid; v_taken integer; v_mine integer;
begin
  perform pg_advisory_xact_lock(hashtext('evntly_launch_offer'));
  select * into m from public.payment_milestones where id = p_milestone_id for update;
  if not found then return 0; end if;
  if m.funding_status not in ('unfunded', 'failed') then return m.discount_cents; end if;
  select customer_user_id into v_customer from public.payment_plans where id = m.plan_id;

  if p_amount_cents <= 0 or p_cap <= 0 then
    update public.payment_milestones set discount_cents = 0, discount_reserved_until = null where id = m.id;
    return 0;
  end if;

  -- This customer already has the discount on another payment.
  select count(*) into v_mine
    from public.payment_milestones pm join public.payment_plans pp on pp.id = pm.plan_id
    where pp.customer_user_id = v_customer and pm.id <> m.id and pm.discount_cents > 0
      and (pm.funding_status in ('processing', 'funded', 'partially_refunded', 'refunded')
           or (pm.funding_status in ('unfunded', 'failed') and pm.discount_reserved_until > now()));

  select count(*) into v_taken
    from public.payment_milestones pm
    where pm.id <> m.id and pm.discount_cents > 0
      and (pm.funding_status in ('processing', 'funded', 'partially_refunded')
           or (pm.funding_status in ('unfunded', 'failed') and pm.discount_reserved_until > now()));

  if v_mine > 0 or v_taken >= p_cap or p_amount_cents >= m.amount_cents then
    update public.payment_milestones set discount_cents = 0, discount_reserved_until = null where id = m.id;
    return 0;
  end if;

  update public.payment_milestones set discount_cents = p_amount_cents, discount_reserved_until = p_until where id = m.id;
  return p_amount_cents;
end; $$;
revoke all on function public.claim_launch_offer(uuid, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_launch_offer(uuid, integer, integer, timestamptz) to service_role;

/** How many of the launch-offer places are taken (paid, or in an open checkout). */
create or replace function public.launch_offer_taken()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.payment_milestones pm
  where pm.discount_cents > 0
    and (pm.funding_status in ('processing', 'funded', 'partially_refunded')
         or (pm.funding_status in ('unfunded', 'failed') and pm.discount_reserved_until > now()));
$$;
revoke all on function public.launch_offer_taken() from public, anon, authenticated;
grant execute on function public.launch_offer_taken() to service_role;

-- A discounted payment is released only while nothing of it has been
-- refunded (its refunds are all-or-nothing), and "fully refunded" means all
-- of what the customer paid.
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
  if m.refunded_cents >= m.amount_cents - m.discount_cents then return; end if;
  if m.discount_cents > 0 and m.refunded_cents > 0 then return; end if;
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
