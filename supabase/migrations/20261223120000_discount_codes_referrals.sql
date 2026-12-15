-- Discount codes, refer-a-friend and Evntly credit (approved by Sai, 15 Dec 2026).
--
-- One discount per payment. Every discount sits on the milestone the same
-- way the $50 launch offer does (payment_milestones.discount_cents,
-- reserved for an open checkout until discount_reserved_until), and
-- discount_kind says which one it is:
--   launch_offer  Evntly's $50 offer. Topped up to the vendor by bank
--                 (vendor_topup_status), as before.
--   code          A discount code the customer typed at checkout.
--   referral      A referred friend's welcome discount on their first booking.
--   credit        Evntly credit the customer earned by referring someone.
-- code, referral and credit are funded out of Evntly's commission: they are
-- never more than the commission on that payment, so Stripe still pays the
-- vendor their full share from the customer's charge and nothing is owed by
-- bank. (Evntly still pays Stripe's card fee on the payment.)
--
-- Referrals: every signed-in user has one referral code. A new user who
-- signs up through someone's link is recorded as referred by them (first
-- link only, no self-referral, new accounts only). When a booking the
-- referred person is the customer or vendor of is completed (every payment
-- released), the referrer earns Evntly credit, once per referral and side.
-- Referrals are off until Sai switches them on (app_settings
-- referrals_enabled).
--
-- Everything here is reached through security definer functions; the new
-- tables have RLS on and no policies, so clients can't read or write them.
--
-- Rollback: supabase/rollbacks/20261223120000_discount_codes_referrals.down.sql

-- ── Discount codes ───────────────────────────────────────────────────────

create table if not exists public.discount_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  kind text not null check (kind in ('fixed', 'percent')),
  amount_cents integer check (amount_cents is null or amount_cents > 0),
  percent_bps integer check (percent_bps is null or (percent_bps > 0 and percent_bps <= 10000)),
  min_total_cents integer not null default 0 check (min_total_cents >= 0),
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  first_booking_only boolean not null default false,
  starts_at timestamptz,
  expires_at timestamptz,
  active boolean not null default true,
  note text check (note is null or length(note) <= 300),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint discount_codes_code_format check (code ~ '^[A-Z0-9]{3,24}$'),
  constraint discount_codes_amount_by_kind check (
    (kind = 'fixed' and amount_cents is not null and percent_bps is null)
    or (kind = 'percent' and percent_bps is not null and amount_cents is null)
  ),
  constraint discount_codes_dates check (expires_at is null or starts_at is null or expires_at > starts_at)
);
create unique index if not exists discount_codes_code_key on public.discount_codes (code);
alter table public.discount_codes enable row level security;
revoke all on public.discount_codes from anon, authenticated;

-- ── Milestone discount kind ──────────────────────────────────────────────

alter table public.payment_milestones
  add column if not exists discount_kind text,
  add column if not exists discount_code_id uuid references public.discount_codes(id) on delete restrict;

-- Every discount so far is the launch offer.
update public.payment_milestones set discount_kind = 'launch_offer'
  where discount_cents > 0 and discount_kind is null;

-- The app deployed before this migration writes discount_cents without a
-- kind (only the launch offer existed). Fill the kind in, and clear it with
-- the discount, so those writes still pass the check below until the new
-- code is live.
create or replace function public.payment_milestones_discount_kind_default()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(new.discount_cents, 0) = 0 then
    new.discount_kind := null;
    new.discount_code_id := null;
  elsif new.discount_kind is null then
    new.discount_kind := 'launch_offer';
  end if;
  return new;
end; $$;
revoke all on function public.payment_milestones_discount_kind_default() from public, anon, authenticated;
drop trigger if exists payment_milestones_discount_kind_default on public.payment_milestones;
create trigger payment_milestones_discount_kind_default
  before insert or update of discount_cents, discount_kind, discount_code_id on public.payment_milestones
  for each row execute function public.payment_milestones_discount_kind_default();

alter table public.payment_milestones drop constraint if exists payment_milestones_discount_kind_check;
alter table public.payment_milestones add constraint payment_milestones_discount_kind_check
  check (
    (discount_cents = 0 and discount_kind is null and discount_code_id is null)
    or (discount_cents > 0 and discount_kind in ('launch_offer', 'code', 'referral', 'credit')
        and (discount_kind = 'code') = (discount_code_id is not null)
        and (discount_kind = 'launch_offer' or vendor_topup_status is null))
  );
create index if not exists payment_milestones_discount_code_idx on public.payment_milestones (discount_code_id)
  where discount_code_id is not null;

-- ── Referrals and credit ─────────────────────────────────────────────────

create table if not exists public.referral_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code text not null unique check (code ~ '^[a-z0-9]{8}$'),
  created_at timestamptz not null default now()
);
alter table public.referral_codes enable row level security;
revoke all on public.referral_codes from anon, authenticated;

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_user_id uuid not null references auth.users(id) on delete cascade,
  referee_user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  customer_rewarded_at timestamptz,
  vendor_rewarded_at timestamptz,
  constraint referrals_no_self check (referrer_user_id <> referee_user_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_user_id);
alter table public.referrals enable row level security;
revoke all on public.referrals from anon, authenticated;

create table if not exists public.customer_credits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  amount_cents integer not null check (amount_cents > 0),
  reason text not null check (reason in ('referral_customer', 'referral_vendor', 'admin')),
  referral_id uuid references public.referrals(id) on delete set null,
  plan_id uuid references public.payment_plans(id) on delete set null,
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now()
);
create unique index if not exists customer_credits_referral_reason_key on public.customer_credits (referral_id, reason)
  where referral_id is not null;
create index if not exists customer_credits_user_idx on public.customer_credits (user_id);
alter table public.customer_credits enable row level security;
revoke all on public.customer_credits from anon, authenticated;

insert into public.app_settings (key, value) values
  ('referrals_enabled', 'false'),
  ('referral_friend_cents', '2000'),
  ('referral_reward_cents', '2000'),
  ('referral_min_total_cents', '30000')
  on conflict (key) do nothing;

-- ── Helpers ──────────────────────────────────────────────────────────────

-- A milestone's discount counts as used while its payment is in flight or
-- paid, or while an open checkout holds it.
create or replace function public.discount_in_use(m public.payment_milestones, include_refunded boolean)
returns boolean language sql stable set search_path = '' as $$
  select m.discount_cents > 0 and (
    m.funding_status in ('processing', 'funded', 'partially_refunded')
    or (include_refunded and m.funding_status = 'refunded')
    or (m.funding_status in ('unfunded', 'failed') and m.discount_reserved_until > now())
  );
$$;
revoke all on function public.discount_in_use(public.payment_milestones, boolean) from public, anon, authenticated;

/** A customer's unspent Evntly credit. Credit spent on a payment comes back if that payment is refunded. */
create or replace function public.credit_balance(p_user_id uuid, p_except_milestone uuid default null)
returns integer language sql stable security definer set search_path = '' as $$
  select greatest(0,
    coalesce((
        select sum(cc.amount_cents) from public.customer_credits cc
        where cc.user_id = p_user_id
          and (cc.plan_id is null or not exists (
            select 1 from public.payment_milestones pm
            where pm.plan_id = cc.plan_id and pm.funding_status in ('refunded', 'partially_refunded')
          ))
      ), 0)
    - coalesce((
        select sum(pm.discount_cents) from public.payment_milestones pm
          join public.payment_plans pp on pp.id = pm.plan_id
        where pp.customer_user_id = p_user_id and pm.discount_kind = 'credit'
          and pm.id is distinct from p_except_milestone
          and public.discount_in_use(pm, false)
      ), 0)
  )::integer;
$$;
revoke all on function public.credit_balance(uuid, uuid) from public, anon, authenticated;
grant execute on function public.credit_balance(uuid, uuid) to service_role;

-- ── Launch offer: count only launch-offer discounts ──────────────────────
-- Same rules as 20261221090000_launch_offer_pilot_terms.sql; other kinds of
-- discount no longer take launch-offer places, and a claim tags its kind.

create or replace function public.launch_offer_taken()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.payment_milestones pm
  where pm.discount_kind = 'launch_offer' and public.discount_in_use(pm, false);
$$;
revoke all on function public.launch_offer_taken() from public, anon, authenticated;
grant execute on function public.launch_offer_taken() to service_role;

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
  if m.funding_status not in ('unfunded', 'failed') then
    return case when m.discount_kind = 'launch_offer' then m.discount_cents else 0 end;
  end if;
  select * into p from public.payment_plans where id = m.plan_id;
  v_customer := p.customer_user_id;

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
    update public.payment_milestones set discount_cents = 0, discount_kind = null, discount_code_id = null, discount_reserved_until = null where id = m.id;
    return 0;
  end if;

  select count(*) into v_mine
    from public.payment_milestones pm join public.payment_plans pp on pp.id = pm.plan_id
    where pp.customer_user_id = v_customer and pm.id <> m.id and pm.discount_kind = 'launch_offer'
      and public.discount_in_use(pm, true);

  select count(*) into v_taken
    from public.payment_milestones pm
    where pm.id <> m.id and pm.discount_kind = 'launch_offer' and public.discount_in_use(pm, false);

  if v_mine > 0 or v_taken >= v_cap or p_amount_cents >= m.amount_cents then
    update public.payment_milestones set discount_cents = 0, discount_kind = null, discount_code_id = null, discount_reserved_until = null where id = m.id;
    return 0;
  end if;

  update public.payment_milestones
    set discount_cents = p_amount_cents, discount_kind = 'launch_offer', discount_code_id = null, discount_reserved_until = p_until
    where id = m.id;
  return p_amount_cents;
end; $$;
revoke all on function public.claim_launch_offer(uuid, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_launch_offer(uuid, integer, integer, timestamptz) to service_role;

-- ── Claiming a commission-funded discount ────────────────────────────────

/**
 * Reserves a code, referral or credit discount on a milestone for an open
 * checkout, re-checking every rule under a lock so two checkouts can't both
 * take a code's last use or the same credit. Returns the discount now on
 * the milestone (0 = refused; the milestone is then left with no discount).
 * p_amount_cents is what the app worked out; it is capped here at the
 * commission on the payment.
 */
create or replace function public.claim_checkout_discount(
  p_milestone_id uuid,
  p_kind text,
  p_amount_cents integer,
  p_code_id uuid,
  p_until timestamptz
)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  m public.payment_milestones;
  p public.payment_plans;
  c public.discount_codes;
  v_customer uuid;
  v_self boolean;
  v_first boolean;
  v_used integer;
  v_cap integer;
  v_amount integer;
begin
  perform pg_advisory_xact_lock(hashtext('evntly_checkout_discount'));
  select * into m from public.payment_milestones where id = p_milestone_id for update;
  if not found then return 0; end if;
  if m.funding_status not in ('unfunded', 'failed') then return 0; end if;
  select * into p from public.payment_plans where id = m.plan_id;
  v_customer := p.customer_user_id;

  -- Commission on this payment, rounded like commissionCents() in money.ts.
  v_cap := round(m.amount_cents::numeric * p.commission_bps / 10000)::integer;
  v_amount := least(coalesce(p_amount_cents, 0), v_cap, m.amount_cents - 1);

  select v_customer = p.vendor_user_id
      or exists (
        select 1 from public.bookings b
          left join public.service_providers sp on sp.id = b.provider_id
          where b.id = p.booking_id
            and (b.provider_owner_user_id = v_customer or sp.owner_user_id = v_customer)
      )
    into v_self;

  -- First booking: no paid payment on any other plan.
  select not exists (
    select 1 from public.payment_milestones pm join public.payment_plans pp on pp.id = pm.plan_id
    where pp.customer_user_id = v_customer and pp.id <> p.id
      and pm.funding_status in ('processing', 'funded', 'partially_refunded', 'refunded')
  ) into v_first;

  if v_amount <= 0 or coalesce(v_self, false) or p_kind not in ('code', 'referral', 'credit') then
    v_amount := 0;
  elsif p_kind = 'code' then
    select * into c from public.discount_codes where id = p_code_id;
    if not found or not c.active
       or (c.starts_at is not null and now() < c.starts_at)
       or (c.expires_at is not null and now() >= c.expires_at)
       or coalesce(p.total_cents, 0) < c.min_total_cents
       or (c.first_booking_only and not v_first) then
      v_amount := 0;
    else
      v_amount := least(v_amount, case
        when c.kind = 'fixed' then coalesce(c.amount_cents, 0)
        when c.kind = 'percent' then floor(m.amount_cents::numeric * coalesce(c.percent_bps, 0) / 10000)::integer
        else 0 end);
      -- One use per customer (a refunded use still counts).
      select count(*) into v_used
        from public.payment_milestones pm join public.payment_plans pp on pp.id = pm.plan_id
        where pp.customer_user_id = v_customer and pm.id <> m.id and pm.discount_code_id = c.id
          and public.discount_in_use(pm, true);
      if v_used > 0 then v_amount := 0; end if;
      if v_amount > 0 and c.max_redemptions is not null then
        select count(*) into v_used from public.payment_milestones pm
          where pm.id <> m.id and pm.discount_code_id = c.id and public.discount_in_use(pm, false);
        if v_used >= c.max_redemptions then v_amount := 0; end if;
      end if;
    end if;
  elsif p_kind = 'referral' then
    v_amount := least(v_amount, coalesce((select value::integer from public.app_settings where key = 'referral_friend_cents'), 2000));
    if coalesce((select value from public.app_settings where key = 'referrals_enabled'), 'false') <> 'true'
       or not exists (select 1 from public.referrals r where r.referee_user_id = v_customer)
       -- Customer and vendor brought in by the same person: no welcome.
       or exists (
         select 1 from public.referrals rc
           join public.referrals rv on rv.referrer_user_id = rc.referrer_user_id
           left join public.bookings b on b.id = p.booking_id
           left join public.service_providers sp on sp.id = b.provider_id
         where rc.referee_user_id = v_customer
           and rv.referee_user_id in (p.vendor_user_id, b.provider_owner_user_id, sp.owner_user_id)
       )
       or coalesce(p.total_cents, 0) < coalesce((select value::integer from public.app_settings where key = 'referral_min_total_cents'), 30000)
       or not v_first
       or exists (
         select 1 from public.payment_milestones pm join public.payment_plans pp on pp.id = pm.plan_id
         where pp.customer_user_id = v_customer and pm.id <> m.id and pm.discount_kind = 'referral'
           and public.discount_in_use(pm, true)
       ) then
      v_amount := 0;
    end if;
  elsif p_kind = 'credit' then
    v_amount := least(v_amount, public.credit_balance(v_customer, m.id));
  end if;

  if v_amount <= 0 then
    update public.payment_milestones set discount_cents = 0, discount_kind = null, discount_code_id = null, discount_reserved_until = null where id = m.id;
    return 0;
  end if;

  update public.payment_milestones
    set discount_cents = v_amount, discount_kind = p_kind,
        discount_code_id = case when p_kind = 'code' then p_code_id else null end,
        discount_reserved_until = p_until
    where id = m.id;
  return v_amount;
end; $$;
revoke all on function public.claim_checkout_discount(uuid, text, integer, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_checkout_discount(uuid, text, integer, uuid, timestamptz) to service_role;

-- ── Referral functions ───────────────────────────────────────────────────

/** The signed-in user's referral code, created on first use. */
create or replace function public.my_customer_referral_code()
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); v_code text;
begin
  if uid is null then raise exception 'Log in first.' using errcode = '42501'; end if;
  select code into v_code from public.referral_codes where user_id = uid;
  if v_code is not null then return v_code; end if;
  loop
    v_code := left(replace(gen_random_uuid()::text, '-', ''), 8);
    begin
      insert into public.referral_codes (user_id, code) values (uid, v_code);
      return v_code;
    exception when unique_violation then
      select code into v_code from public.referral_codes where user_id = uid;
      if v_code is not null then return v_code; end if;
    end;
  end loop;
end; $$;
revoke all on function public.my_customer_referral_code() from public, anon;
grant execute on function public.my_customer_referral_code() to authenticated;

/**
 * Records that the signed-in user was referred by the owner of p_code.
 * Only for new accounts (made in the last 7 days) with no bookings or
 * payment plans yet, once, and never by themselves. Returns true if recorded.
 */
create or replace function public.claim_referral(p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); v_referrer uuid; v_created timestamptz;
begin
  if uid is null then return false; end if;
  if coalesce((select value from public.app_settings where key = 'referrals_enabled'), 'false') <> 'true' then return false; end if;
  select user_id into v_referrer from public.referral_codes where code = lower(p_code);
  if v_referrer is null or v_referrer = uid then return false; end if;
  select created_at into v_created from auth.users where id = uid;
  if v_created is null or v_created < now() - interval '7 days' then return false; end if;
  if exists (select 1 from public.payment_plans where customer_user_id = uid or vendor_user_id = uid) then return false; end if;
  if exists (select 1 from public.bookings where client_user_id = uid) then return false; end if;
  insert into public.referrals (referrer_user_id, referee_user_id) values (v_referrer, uid)
    on conflict (referee_user_id) do nothing;
  return found;
end; $$;
revoke all on function public.claim_referral(text) from public, anon;
grant execute on function public.claim_referral(text) to authenticated;

/** The signed-in user's referral numbers. Counts only: never who. */
create or replace function public.my_referral_summary()
returns table (code text, joined integer, rewarded integer, credit_cents integer)
language sql stable security definer set search_path = '' as $$
  select
    (select rc.code from public.referral_codes rc where rc.user_id = auth.uid()),
    (select count(*)::integer from public.referrals r where r.referrer_user_id = auth.uid()),
    (select count(*)::integer from public.customer_credits cc
       where cc.user_id = auth.uid() and cc.reason in ('referral_customer', 'referral_vendor')),
    public.credit_balance(auth.uid());
$$;
revoke all on function public.my_referral_summary() from public, anon;
grant execute on function public.my_referral_summary() to authenticated;

/**
 * Gives the referrer their credit once a referred person's booking is
 * completed: once for the referred person's first completed booking as a
 * customer, once for their first as a vendor. Not when the referrer is the
 * other side of that booking, and at most 20 rewards per referrer.
 * Returns how many rewards were given. Safe to call more than once.
 */
create or replace function public.grant_referral_rewards(p_plan_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  p public.payment_plans;
  r public.referrals;
  v_amount integer;
  v_given integer := 0;
  v_owner uuid;
  v_listing_owner uuid;
begin
  select * into p from public.payment_plans where id = p_plan_id;
  if not found or p.status <> 'completed' then return 0; end if;
  select b.provider_owner_user_id, sp.owner_user_id into v_owner, v_listing_owner
    from public.bookings b left join public.service_providers sp on sp.id = b.provider_id
    where b.id = p.booking_id;
  -- Booking your own listing earns nobody anything.
  if p.customer_user_id = p.vendor_user_id
     or p.customer_user_id in (v_owner, v_listing_owner) then
    return 0;
  end if;
  -- Customer and vendor referred by the same person: no rewards.
  if exists (
    select 1 from public.referrals rc join public.referrals rv on rv.referrer_user_id = rc.referrer_user_id
    where rc.referee_user_id = p.customer_user_id
      and rv.referee_user_id in (p.vendor_user_id, v_owner, v_listing_owner)
  ) then
    return 0;
  end if;
  if coalesce((select value from public.app_settings where key = 'referrals_enabled'), 'false') <> 'true' then return 0; end if;
  v_amount := coalesce((select value::integer from public.app_settings where key = 'referral_reward_cents'), 2000);
  if v_amount <= 0 then return 0; end if;

  -- The referred person booked as a customer.
  select * into r from public.referrals where referee_user_id = p.customer_user_id for update;
  if found then perform pg_advisory_xact_lock(hashtext('evntly_referral_reward:' || r.referrer_user_id::text)); end if;
  if found and r.customer_rewarded_at is null
     and r.referrer_user_id is distinct from p.vendor_user_id
     and r.referrer_user_id is distinct from v_owner
     and r.referrer_user_id is distinct from v_listing_owner
     and (select count(*) from public.customer_credits where user_id = r.referrer_user_id and reason in ('referral_customer', 'referral_vendor')) < 20
     and exists (select 1 from public.payment_milestones pm where pm.plan_id = p.id and pm.payout_status = 'paid') then
    insert into public.customer_credits (user_id, amount_cents, reason, referral_id, plan_id)
      values (r.referrer_user_id, v_amount, 'referral_customer', r.id, p.id)
      on conflict do nothing;
    if found then
      update public.referrals set customer_rewarded_at = now() where id = r.id;
      v_given := v_given + 1;
    end if;
  end if;

  -- The referred person was the vendor.
  select * into r from public.referrals where referee_user_id = p.vendor_user_id for update;
  if found then perform pg_advisory_xact_lock(hashtext('evntly_referral_reward:' || r.referrer_user_id::text)); end if;
  if found and r.vendor_rewarded_at is null and r.referrer_user_id <> p.customer_user_id
     and (select count(*) from public.customer_credits where user_id = r.referrer_user_id and reason in ('referral_customer', 'referral_vendor')) < 20
     and exists (select 1 from public.payment_milestones pm where pm.plan_id = p.id and pm.payout_status = 'paid') then
    insert into public.customer_credits (user_id, amount_cents, reason, referral_id, plan_id)
      values (r.referrer_user_id, v_amount, 'referral_vendor', r.id, p.id)
      on conflict do nothing;
    if found then
      update public.referrals set vendor_rewarded_at = now() where id = r.id;
      v_given := v_given + 1;
    end if;
  end if;

  return v_given;
end; $$;
revoke all on function public.grant_referral_rewards(uuid) from public, anon, authenticated;
grant execute on function public.grant_referral_rewards(uuid) to service_role;

-- ── Admin reads ──────────────────────────────────────────────────────────
-- The admin pages read through RLS (is_admin(), which needs aal2), like
-- /admin/payments. Nobody else can read these tables; all writes go
-- through server actions with the service role.

grant select on public.discount_codes, public.referrals, public.customer_credits to authenticated;

drop policy if exists discount_codes_admin_read on public.discount_codes;
create policy discount_codes_admin_read on public.discount_codes for select to authenticated using (public.is_admin());
drop policy if exists referrals_admin_read on public.referrals;
create policy referrals_admin_read on public.referrals for select to authenticated using (public.is_admin());
drop policy if exists customer_credits_admin_read on public.customer_credits;
create policy customer_credits_admin_read on public.customer_credits for select to authenticated using (public.is_admin());
