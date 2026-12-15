-- Discount codes, referrals and credit (20261223120000), against a real
-- database. Runs everything in one transaction and rolls it back:
--   { echo 'begin;'; cat supabase/migrations/20261223120000_discount_codes_referrals.sql \
--       supabase/tests/discounts_referrals_regression.sql; echo 'rollback;'; } \
--   | docker exec -i supabase_db_evntly-qa psql -U postgres -v ON_ERROR_STOP=1 -q
-- (On a database without the launch-offer migrations, cat
-- 20261220090000_launch_offer.sql and 20261221090000_launch_offer_pilot_terms.sql first.)
-- Prints "ALL PASSED"; any failed rule stops with an assertion error.
do $t$
declare
  v_vendor uuid := gen_random_uuid(); v_cust uuid := gen_random_uuid(); v_ref uuid := gen_random_uuid(); v_cust2 uuid := gen_random_uuid();
  v_booking text; v_booking2 text; v_plan uuid; v_plan2 uuid; v_m1 uuid; v_m2 uuid; v_m3 uuid; v_code uuid; v_code2 uuid; r int; b boolean; t text;
  until timestamptz := now() + interval '40 minutes';
begin
  perform set_config('request.jwt.claims', '', true);
  insert into auth.users (id, email, aud, role, instance_id, created_at) values
    (v_vendor, 'dc-vendor@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now()),
    (v_cust, 'dc-cust@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now()),
    (v_ref, 'dc-ref@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now() - interval '60 days'),
    (v_cust2, 'dc-cust2@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now() - interval '60 days');
  insert into public.bookings (provider_id, provider_name, provider_owner_email, service_type, event_date, total_price, status, escrow_status, client_email, client_name)
  values ((select id from public.service_providers where is_demo limit 1), 'DC Vendor', 'dc-vendor@example.invalid', 'dj', current_date + 30, 1000, 'pending', 'unpaid', 'dc-cust2@example.invalid', 'DC Cust')
  returning id into v_booking;

  -- Referrals: switch on.
  update public.app_settings set value = 'true' where key = 'referrals_enabled';

  -- Referral code + claim (as users).
  perform set_config('request.jwt.claims', json_build_object('sub', v_ref, 'role', 'authenticated')::text, true);
  set local role authenticated;
  t := public.my_customer_referral_code();
  assert t ~ '^[a-z0-9]{8}$', 'code format';
  assert public.my_customer_referral_code() = t, 'code stable';
  assert public.claim_referral(t) = false, 'no self-referral';
  -- Clients can't read the tables directly.
  begin
    perform count(*) from public.referral_codes; raise exception 'FAIL referral_codes readable';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.discount_codes) = 0, 'non-admin sees no discount codes';
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert public.claim_referral(upper(t)) = true, 'new user can be referred (code case-insensitive)';
  assert public.claim_referral(t) = false, 'only once';
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_cust2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert public.claim_referral(t) = false, 'old account cannot be referred';
  reset role;
  raise notice 'ok referral claim rules';

  perform set_config('request.jwt.claims', '', true);
  -- Plans: v_cust books v_vendor, $1000 total, 7%.
  insert into public.payment_plans (booking_id, vendor_user_id, customer_user_id, plan_type, total_cents, status, commission_bps)
    values (v_booking, v_vendor, v_cust, 'deposit_milestones', 100000, 'agreed', 700) returning id into v_plan;
  insert into public.payment_milestones (plan_id, position, kind, name, amount_cents) values (v_plan, 0, 'deposit', 'Dep', 30000) returning id into v_m1;
  insert into public.payment_milestones (plan_id, position, kind, name, amount_cents) values (v_plan, 1, 'milestone', 'Rest', 70000) returning id into v_m2;

  -- Codes.
  insert into public.discount_codes (code, kind, amount_cents, max_redemptions) values ('ONEUSE', 'fixed', 5000, 1) returning id into v_code;
  insert into public.discount_codes (code, kind, percent_bps, min_total_cents) values ('BIGONLY', 'percent', 1000, 200000) returning id into v_code2;
  begin insert into public.discount_codes (code, kind, amount_cents) values ('bad code', 'fixed', 100); raise exception 'FAIL bad code format';
  exception when check_violation then null; end;

  -- Code capped at the commission: 7% of $300 = $21.
  r := public.claim_checkout_discount(v_m1, 'code', 5000, v_code, until);
  assert r = 2100, 'code capped at commission, got ' || r;
  assert (select discount_kind from public.payment_milestones where id = v_m1) = 'code', 'kind tagged';
  -- Same customer, other milestone: one use per customer (and max 1 total).
  r := public.claim_checkout_discount(v_m2, 'code', 5000, v_code, until);
  assert r = 0, 'one use per customer';
  -- Min total not met.
  r := public.claim_checkout_discount(v_m2, 'code', 7000, v_code2, until);
  assert r = 0, 'min total enforced';
  -- Launch offer places don't count code discounts.
  assert public.launch_offer_taken() = 0, 'codes do not take launch places';
  raise notice 'ok code rules';

  -- Referral welcome on first booking: capped at 7% of $700 = $49.
  r := public.claim_checkout_discount(v_m2, 'referral', 2000, null, until);
  assert r = 2000, 'referral welcome, got ' || r;
  -- No second welcome.
  update public.payment_milestones set funding_status = 'funded' where id = v_m2;
  r := public.claim_checkout_discount(v_m1, 'referral', 2000, null, until);
  assert r = 0, 'one welcome';
  assert (select discount_cents from public.payment_milestones where id = v_m1) = 0, 'refused claim clears milestone';
  raise notice 'ok referral welcome';

  -- Self-booking refused.
  update public.payment_plans set customer_user_id = v_vendor where id = v_plan;
  r := public.claim_checkout_discount(v_m1, 'code', 1000, v_code2, until);
  assert r = 0, 'self booking refused';
  update public.payment_plans set customer_user_id = v_cust where id = v_plan;

  -- Constraint: commission-funded discounts can't owe a top-up.
  begin
    update public.payment_milestones set vendor_topup_status = 'owed' where id = v_m2;
    raise exception 'FAIL topup on referral discount';
  exception when check_violation then null; end;

  -- Completion rewards the referrer once.
  update public.payment_milestones set funding_status = 'funded', payout_status = 'paid' where plan_id = v_plan;
  update public.payment_plans set status = 'completed' where id = v_plan;
  r := public.grant_referral_rewards(v_plan);
  assert r = 1, 'reward given, got ' || r;
  assert public.grant_referral_rewards(v_plan) = 0, 'reward once';
  assert public.credit_balance(v_ref) = 2000, 'referrer credit';
  raise notice 'ok reward';

  -- Referrer spends credit, capped and not double-spent across two checkouts.
  insert into public.bookings (provider_id, provider_name, provider_owner_email, service_type, event_date, total_price, status, escrow_status, client_email, client_name)
  values ((select id from public.service_providers where is_demo limit 1), 'DC Vendor', 'dc-vendor@example.invalid', 'dj', current_date + 40, 1000, 'pending', 'unpaid', 'dc-ref@example.invalid', 'DC Ref')
  returning id into v_booking2;
  insert into public.payment_plans (booking_id, vendor_user_id, customer_user_id, plan_type, total_cents, status, commission_bps)
    values (v_booking2, v_vendor, v_ref, 'full', 100000, 'agreed', 700) returning id into v_plan2;
  insert into public.payment_milestones (plan_id, position, kind, name, amount_cents) values (v_plan2, 0, 'full', 'A', 20000) returning id into v_m3;
  r := public.claim_checkout_discount(v_m3, 'credit', 2000, null, until);
  assert r = 1400, 'credit capped at 7% of $200, got ' || r;
  assert public.credit_balance(v_ref) = 600, 'balance after reservation';
  insert into public.payment_milestones (plan_id, position, kind, name, amount_cents) values (v_plan2, 1, 'milestone', 'B', 80000) returning id into v_m1;
  r := public.claim_checkout_discount(v_m1, 'credit', 5600, null, until);
  assert r = 600, 'only the rest of the credit, got ' || r;
  -- Refund returns credit.
  update public.payment_milestones set funding_status = 'refunded' where id = v_m3;
  assert public.credit_balance(v_ref) = 1400, 'refunded credit comes back';
  raise notice 'ok credit';

  -- Summary as the referrer.
  perform set_config('request.jwt.claims', json_build_object('sub', v_ref, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select joined from public.my_referral_summary()) = 1, 'summary joined';
  assert (select rewarded from public.my_referral_summary()) = 1, 'summary rewarded';
  -- Service-role-only functions are refused.
  begin perform public.grant_referral_rewards(v_plan); raise exception 'FAIL client granted reward';
  exception when insufficient_privilege then null; end;
  begin perform public.claim_checkout_discount(v_m1, 'credit', 100, null, until); raise exception 'FAIL client claimed discount';
  exception when insufficient_privilege then null; end;
  begin perform public.credit_balance(v_cust); raise exception 'FAIL client read balance';
  exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'ok permissions';

  -- Launch offer still works and tags its kind.
  r := public.claim_launch_offer(v_m1, 5000, 5, until);
  raise notice 'launch claim on old-account plan: %', r;

  -- ── Review fixes ──
  declare
    v_c3 uuid := gen_random_uuid(); v_v3 uuid := gen_random_uuid(); v_s uuid := gen_random_uuid();
    v_b3 text; v_p3 uuid; v_m4 uuid; v_code3 uuid; x int;
  begin
    perform set_config('request.jwt.claims', '', true);
    insert into auth.users (id, email, aud, role, instance_id, created_at) values
      (v_c3, 'dc-c3@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now()),
      (v_v3, 'dc-v3@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now()),
      (v_s, 'dc-s@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now());

    -- One person referred both the customer and the vendor: no welcome, no reward.
    insert into public.referrals (referrer_user_id, referee_user_id) values (v_ref, v_c3), (v_ref, v_v3);
    insert into public.bookings (provider_id, provider_name, provider_owner_email, service_type, event_date, total_price, status, escrow_status, client_email, client_name)
    values ((select id from public.service_providers where is_demo limit 1), 'DC V3', 'dc-v3@example.invalid', 'dj', current_date + 50, 300, 'pending', 'unpaid', 'dc-c3@example.invalid', 'DC C3')
    returning id into v_b3;
    insert into public.payment_plans (booking_id, vendor_user_id, customer_user_id, plan_type, total_cents, status, commission_bps)
      values (v_b3, v_v3, v_c3, 'full', 30000, 'agreed', 700) returning id into v_p3;
    insert into public.payment_milestones (plan_id, position, kind, name, amount_cents) values (v_p3, 0, 'full', 'All', 30000) returning id into v_m4;
    r := public.claim_checkout_discount(v_m4, 'referral', 2000, null, until);
    assert r = 0, 'ring: no welcome, got ' || r;
    update public.payment_milestones set funding_status = 'funded', payout_status = 'paid' where id = v_m4;
    update public.payment_plans set status = 'completed' where id = v_p3;
    assert public.grant_referral_rewards(v_p3) = 0, 'ring: no rewards';

    -- Booking a listing you own earns the referrer nothing (vendor id differs).
    insert into public.referrals (referrer_user_id, referee_user_id) values (v_ref, v_s);
    insert into public.bookings (provider_id, provider_name, provider_owner_email, provider_owner_user_id, service_type, event_date, total_price, status, escrow_status, client_email, client_name, client_user_id)
    values ((select id from public.service_providers where is_demo limit 1), 'DC S', 'dc-s@example.invalid', v_s, 'dj', current_date + 55, 300, 'pending', 'unpaid', 'dc-s@example.invalid', 'DC S', v_s)
    returning id into v_b3;
    insert into public.payment_plans (booking_id, vendor_user_id, customer_user_id, plan_type, total_cents, status, commission_bps)
      values (v_b3, v_vendor, v_s, 'full', 30000, 'completed', 700) returning id into v_p3;
    insert into public.payment_milestones (plan_id, position, kind, name, amount_cents, funding_status, payout_status)
      values (v_p3, 0, 'full', 'All', 30000, 'funded', 'paid');
    assert public.grant_referral_rewards(v_p3) = 0, 'own listing: no reward';
    raise notice 'ok self-booking and ring';

    -- The database sets amounts itself: welcome at referral_friend_cents, code at its face value.
    delete from public.referrals where referee_user_id = v_v3; -- now only the customer was referred
    update public.payment_milestones set funding_status = 'unfunded', payout_status = 'not_started' where plan_id in (select id from public.payment_plans where customer_user_id = v_c3);
    update public.payment_plans set status = 'agreed', total_cents = 200000 where customer_user_id = v_c3;
    update public.payment_milestones set amount_cents = 200000 where plan_id in (select id from public.payment_plans where customer_user_id = v_c3) returning id into v_m4;
    r := public.claim_checkout_discount(v_m4, 'referral', 999999, null, until);
    assert r = 2000, 'welcome capped at referral_friend_cents, got ' || r;
    update public.app_settings set value = 'false' where key = 'referrals_enabled';
    r := public.claim_checkout_discount(v_m4, 'referral', 2000, null, until);
    assert r = 0, 'no welcome while referrals are off';
    update public.app_settings set value = 'true' where key = 'referrals_enabled';
    insert into public.discount_codes (code, kind, amount_cents) values ('FIVEOFF', 'fixed', 500) returning id into v_code3;
    r := public.claim_checkout_discount(v_m4, 'code', 999999, v_code3, until);
    assert r = 500, 'code at face value, got ' || r;
    raise notice 'ok amounts set by the database';

    -- Old-app writes: a discount without a kind is the launch offer; zero clears it.
    update public.payment_milestones set discount_cents = 0 where id = v_m4;
    assert (select discount_kind is null and discount_code_id is null from public.payment_milestones where id = v_m4), 'zero clears kind';
    update public.payment_milestones set discount_cents = 5000 where id = v_m4;
    assert (select discount_kind from public.payment_milestones where id = v_m4) = 'launch_offer', 'kind defaults to launch_offer';
    update public.payment_milestones set discount_cents = 0 where id = v_m4;
    raise notice 'ok deployed-app writes';

    -- A refund on the booking that earned a reward takes that credit back.
    update public.payment_milestones set discount_cents = 0 where plan_id = v_plan2;
    x := public.credit_balance(v_ref);
    assert x = 2000, 'credit before refund, got ' || x;
    update public.payment_milestones set funding_status = 'refunded' where id = v_m2;
    assert public.credit_balance(v_ref) = 0, 'refunded booking: reward credit withdrawn';
    raise notice 'ok refund withdraws reward';
  end;

  raise notice 'ALL PASSED';
end $t$;
