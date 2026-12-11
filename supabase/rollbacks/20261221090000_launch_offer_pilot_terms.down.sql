-- Rollback for 20261221090000_launch_offer_pilot_terms.sql.
-- Puts back claim_launch_offer from 20261220090000_launch_offer.sql (no
-- minimum total, no self-booking check, no end date, cap as passed in).
-- Safe at any time: no data changes. Payments already discounted keep it.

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
