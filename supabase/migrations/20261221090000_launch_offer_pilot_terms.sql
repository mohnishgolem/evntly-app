-- Launch offer pilot terms (approved by Sai, 11 Dec 2026).
--
-- claim_launch_offer now refuses the $50 discount (clears any reservation
-- and returns 0) when:
--   * the booking's total (payment_plans.total_cents, the whole plan, not
--     this one payment) is under $300;
--   * the paying customer is the vendor: the plan's vendor_user_id, the
--     booking's provider_owner_user_id, or the listing's owner_user_id;
--   * it's 1 Feb 2027 or later, Sydney time (2027-01-31 13:00 UTC, AEDT);
--   * 5 places are taken. The app passes LAUNCH_OFFER_CAP (5) as p_cap;
--     the function also never allows more than 5, whatever it's passed.
-- The end date and the 5 are written here as well as in
-- src/lib/payments/launch-offer.ts: changing either later needs both.
--
-- Signature, grants and everything else are unchanged.
--
-- Rollback: supabase/rollbacks/20261221090000_launch_offer_pilot_terms.down.sql

create or replace function public.claim_launch_offer(
  p_milestone_id uuid,
  p_amount_cents integer,
  p_cap integer,
  p_until timestamptz
)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  m public.payment_milestones;
  p public.payment_plans;
  v_customer uuid;
  v_taken integer;
  v_mine integer;
  v_self boolean;
  v_cap integer := least(coalesce(p_cap, 0), 5);
begin
  perform pg_advisory_xact_lock(hashtext('evntly_launch_offer'));
  select * into m from public.payment_milestones where id = p_milestone_id for update;
  if not found then return 0; end if;
  if m.funding_status not in ('unfunded', 'failed') then return m.discount_cents; end if;
  select * into p from public.payment_plans where id = m.plan_id;
  v_customer := p.customer_user_id;

  -- A vendor paying for their own listing.
  select v_customer = p.vendor_user_id
      or exists (
        select 1 from public.bookings b
          left join public.service_providers sp on sp.id = b.provider_id
          where b.id = p.booking_id
            and (b.provider_owner_user_id = v_customer or sp.owner_user_id = v_customer)
      )
    into v_self;

  if p_amount_cents <= 0 or v_cap <= 0
     or now() >= timestamptz '2027-01-31 13:00:00+00'
     or coalesce(p.total_cents, 0) < 30000
     or coalesce(v_self, false) then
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

  if v_mine > 0 or v_taken >= v_cap or p_amount_cents >= m.amount_cents then
    update public.payment_milestones set discount_cents = 0, discount_reserved_until = null where id = m.id;
    return 0;
  end if;

  update public.payment_milestones set discount_cents = p_amount_cents, discount_reserved_until = p_until where id = m.id;
  return p_amount_cents;
end; $$;
revoke all on function public.claim_launch_offer(uuid, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_launch_offer(uuid, integer, integer, timestamptz) to service_role;
