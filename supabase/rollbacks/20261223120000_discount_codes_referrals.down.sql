-- Rollback for 20261223120000_discount_codes_referrals.sql.
-- Run only after the app version that uses these is no longer deployed.
-- Restores the launch-offer functions as 20261220090000/20261221090000 left
-- them (inlined below) and drops everything this added.
-- Discounts of kind code/referral/credit on paid milestones stay in
-- discount_cents; check none exist before running:
--   select count(*) from public.payment_milestones where discount_kind in ('code','referral','credit');

drop function if exists public.grant_referral_rewards(uuid);
drop function if exists public.my_referral_summary();
drop function if exists public.claim_referral(text);
drop function if exists public.my_customer_referral_code();
drop function if exists public.claim_checkout_discount(uuid, text, integer, uuid, timestamptz);
drop function if exists public.credit_balance(uuid, uuid);

create or replace function public.launch_offer_taken()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.payment_milestones pm
  where pm.discount_cents > 0
    and (pm.funding_status in ('processing', 'funded', 'partially_refunded')
         or (pm.funding_status in ('unfunded', 'failed') and pm.discount_reserved_until > now()));
$$;
revoke all on function public.launch_offer_taken() from public, anon, authenticated;
grant execute on function public.launch_offer_taken() to service_role;

-- claim_launch_offer as 20261221090000_launch_offer_pilot_terms.sql left it.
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

drop function if exists public.discount_in_use(public.payment_milestones, boolean);

drop trigger if exists payment_milestones_discount_kind_default on public.payment_milestones;
drop function if exists public.payment_milestones_discount_kind_default();
alter table public.payment_milestones drop constraint if exists payment_milestones_discount_kind_check;
drop index if exists public.payment_milestones_discount_code_idx;
alter table public.payment_milestones drop column if exists discount_code_id, drop column if exists discount_kind;

drop table if exists public.customer_credits;
drop table if exists public.referrals;
drop table if exists public.referral_codes;
drop table if exists public.discount_codes;

delete from public.app_settings where key in ('referrals_enabled', 'referral_friend_cents', 'referral_reward_cents', 'referral_min_total_cents');
