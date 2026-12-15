-- Rollback for 20261223120000_discount_codes_referrals.sql.
-- Run only after the app version that uses these is no longer deployed.
-- Restores the launch-offer functions from 20261221090000 (re-run that
-- migration's two create-or-replace statements after this file, and
-- 20261220090000's launch_offer_taken) and drops everything this added.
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
-- Then re-run claim_launch_offer from 20261221090000_launch_offer_pilot_terms.sql.

drop function if exists public.discount_in_use(public.payment_milestones, boolean);

alter table public.payment_milestones drop constraint if exists payment_milestones_discount_kind_check;
drop index if exists public.payment_milestones_discount_code_idx;
alter table public.payment_milestones drop column if exists discount_code_id, drop column if exists discount_kind;

drop table if exists public.customer_credits;
drop table if exists public.referrals;
drop table if exists public.referral_codes;
drop table if exists public.discount_codes;

delete from public.app_settings where key in ('referrals_enabled', 'referral_friend_cents', 'referral_reward_cents', 'referral_min_total_cents');
