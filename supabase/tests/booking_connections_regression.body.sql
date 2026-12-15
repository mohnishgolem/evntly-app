-- Booking connections (20261223090000_booking_connections) against the real
-- schema: members can read a booking and its thread and write in it, and
-- every customer-only action (cancel, payment plan, review, dispute, invite)
-- still refuses them. Body only: run it inside a transaction that ends in
-- ROLLBACK, after the migration, e.g. on the local QA database:
--
--   (echo 'begin;'; cat supabase/migrations/20261223090000_booking_connections.sql \
--     supabase/tests/booking_connections_regression.body.sql; echo 'rollback;') \
--   | docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -v ON_ERROR_STOP=1
--
-- Never against production. Fixture rows are created here and rolled back;
-- the triggers that would need legal consents for the made-up accounts are
-- switched off for this transaction only.

alter table public.service_providers disable trigger user;
alter table public.messages disable trigger enforce_legal_messages;
alter table public.reviews disable trigger zz_sync_user_ids;

do $$
declare
  c_id uuid := gen_random_uuid();   -- customer
  v_id uuid := gen_random_uuid();   -- vendor
  m_id uuid := gen_random_uuid();   -- member
  o_id uuid := gen_random_uuid();   -- outsider
  sp_id text := 'conn-test-' || replace(gen_random_uuid()::text, '-', '');
  b_id text; conv text; plan_id uuid; tok text; inv uuid; n int; ok boolean; s text;
  results jsonb := '[]'::jsonb;
  failed int;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, instance_id)
  values (c_id, 'conn-customer@example.invalid', '{"full_name":"Cara Customer"}', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
         (v_id, 'conn-vendor@example.invalid', '{"full_name":"Vic Vendor"}', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
         (m_id, 'conn-member@example.invalid', '{"full_name":"Mo Member"}', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
         (o_id, 'conn-outsider@example.invalid', '{"full_name":"Ozzy Outsider"}', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
  insert into public.service_providers (id, name, service_type, owner_email, owner_user_id, status)
  values (sp_id, 'Conn Test DJs', 'dj', 'conn-vendor@example.invalid', v_id, 'approved');
  insert into public.bookings (provider_id, provider_name, service_type, event_date, status, client_email, client_user_id,
                               provider_owner_email, provider_owner_user_id, total_price)
  values (sp_id, 'Conn Test DJs', 'dj', (now() at time zone 'Australia/Sydney')::date + 30, 'confirmed',
          'conn-customer@example.invalid', c_id, 'conn-vendor@example.invalid', v_id, 1200)
  returning id into b_id;
  conv := sp_id || ':' || c_id::text;
  insert into public.payment_plans (booking_id, vendor_user_id, customer_user_id, plan_type, total_cents)
  values (b_id, v_id, c_id, 'full', 120000) returning id into plan_id;

  -- Customer creates an invite; the member accepts it.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', c_id, 'role', 'authenticated', 'email', 'conn-customer@example.invalid')::text, true);
  -- Something the customer said to the vendor before inviting anyone.
  insert into public.messages (conversation_id, sender_email, provider_id, content, customer_initiated)
  values (conv, 'conn-customer@example.invalid', sp_id, 'Earlier: surprise party, call 0400 000 000', true);
  execute 'reset role';
  update public.messages set created_at = now() - interval '1 hour' where conversation_id = conv;
  execute 'set local role authenticated';
  select i.token, i.invite_id into tok, inv from public.create_booking_invite(b_id) i;
  results := results || jsonb_build_object('step', '1 customer creates invite', 'pass', tok ~ '^[0-9a-f]{64}$');

  perform set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated', 'email', 'conn-member@example.invalid')::text, true);
  results := results || jsonb_build_object('step', '2 member accepts', 'pass', public.accept_booking_invite(tok) = b_id);

  -- Reads.
  select count(*) into n from public.bookings where id = b_id;
  results := results || jsonb_build_object('step', '3 member cannot read the bookings row (price, notes)', 'pass', n = 0);
  select count(*) into n from public.member_booking(b_id);
  results := results || jsonb_build_object('step', '3a member reads the booking through member_booking', 'pass', n = 1);
  select string_agg(role || '/' || name, ',' order by role) into s from public.booking_people(b_id);
  results := results || jsonb_build_object('step', '3b member sees who is planning', 'pass', s = 'customer/Cara C.,member/Mo M.', 'got', s);
  select count(*) into n from public.payment_plans where booking_id = b_id;
  results := results || jsonb_build_object('step', '4 member cannot read payment plan', 'pass', n = 0);
  select count(*) into n from public.job_cards where booking_id = b_id;
  results := results || jsonb_build_object('step', '5 member cannot read job card', 'pass', n = 0);

  -- Customer-only actions.
  update public.bookings set status = 'cancelled' where id = b_id;
  get diagnostics n = row_count;
  results := results || jsonb_build_object('step', '6 member cannot cancel', 'pass', n = 0);
  s := null;
  begin perform public.respond_to_payment_plan(plan_id, true, null); ok := false; exception when others then ok := true; s := sqlerrm; end;
  results := results || jsonb_build_object('step', '7 member cannot agree the payment plan', 'pass', ok, 'got', s);
  s := null;
  begin perform public.open_booking_dispute(b_id, 'no_show', 'The vendor did not turn up to the event at all.', null); ok := false;
  exception when others then ok := true; s := sqlerrm; end;
  results := results || jsonb_build_object('step', '8 member cannot open a dispute', 'pass', ok, 'got', s);
  begin perform public.create_booking_invite(b_id); ok := false; exception when others then ok := true; end;
  results := results || jsonb_build_object('step', '9 member cannot invite', 'pass', ok);

  -- Messages.
  insert into public.messages (conversation_id, sender_email, provider_id, content, customer_initiated)
  values (conv, 'conn-member@example.invalid', sp_id, 'Hello from the member', true);
  select count(*) into n from public.messages where conversation_id = conv and sender_user_id = m_id and recipient_user_id = v_id;
  results := results || jsonb_build_object('step', '10 member message goes to the vendor', 'pass', n = 1);
  select string_agg(sender_role || '/' || sender_name, ',') into s from public.conversation_messages(conv);
  results := results || jsonb_build_object('step', '11 member reads thread from when they joined, not before', 'pass', s = 'member/Mo M.', 'got', s);
  select count(*) into n from public.messages where conversation_id = conv;
  results := results || jsonb_build_object('step', '11a earlier message rows hidden from member', 'pass', n = 1, 'got', n);
  select count(*) into n from public.my_conversations() where conversation_id = conv and last_content like '%0400%';
  results := results || jsonb_build_object('step', '11b member inbox does not show the earlier message', 'pass', n = 0);

  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated', 'email', 'conn-vendor@example.invalid')::text, true);
  select string_agg(sender_name, ',' order by created_at) into s from public.conversation_messages(conv);
  results := results || jsonb_build_object('step', '12 vendor sees member name', 'pass', s = 'Cara C.,Mo M.', 'got', s);
  perform set_config('request.jwt.claims', json_build_object('sub', c_id, 'role', 'authenticated', 'email', 'conn-customer@example.invalid')::text, true);
  select count(*) into n from public.conversation_messages(conv);
  results := results || jsonb_build_object('step', '13 customer sees member message', 'pass', n = 2);
  select count(*) into n from public.my_conversations() where conversation_id = conv;
  results := results || jsonb_build_object('step', '14 customer inbox shows the thread', 'pass', n = 1);

  -- Review: completed booking, member tries to review.
  execute 'reset role';
  update public.bookings set status = 'completed' where id = b_id;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated', 'email', 'conn-member@example.invalid')::text, true);
  begin
    insert into public.reviews (provider_id, booking_id, reviewer_email, reviewer_user_id, rating, comment)
    values (sp_id, b_id, 'conn-member@example.invalid', m_id, 5, 'Great');
    ok := false;
  exception when others then ok := true; s := sqlerrm; end;
  results := results || jsonb_build_object('step', '15 member cannot review', 'pass', ok, 'got', s);

  -- Outsider.
  perform set_config('request.jwt.claims', json_build_object('sub', o_id, 'role', 'authenticated', 'email', 'conn-outsider@example.invalid')::text, true);
  select count(*) into n from public.bookings where id = b_id;
  results := results || jsonb_build_object('step', '16 outsider cannot read booking', 'pass', n = 0);
  select count(*) into n from public.conversation_messages(conv);
  results := results || jsonb_build_object('step', '17 outsider cannot read thread', 'pass', n = 0);
  begin
    insert into public.messages (conversation_id, sender_email, provider_id, content) values (conv, 'conn-outsider@example.invalid', sp_id, 'hi');
    ok := false;
  exception when others then ok := true; end;
  results := results || jsonb_build_object('step', '18 outsider cannot write in thread', 'pass', ok);
  begin perform public.accept_booking_invite(tok); ok := false; exception when others then ok := true; end;
  results := results || jsonb_build_object('step', '19 used token rejected', 'pass', ok);

  -- Expired and revoked tokens (a completed booking can still have invites).
  perform set_config('request.jwt.claims', json_build_object('sub', c_id, 'role', 'authenticated', 'email', 'conn-customer@example.invalid')::text, true);
  select i.token, i.invite_id into tok, inv from public.create_booking_invite(b_id) i;
  execute 'reset role';
  update public.booking_invites set expires_at = now() - interval '1 minute' where id = inv;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', o_id, 'role', 'authenticated', 'email', 'conn-outsider@example.invalid')::text, true);
  begin perform public.accept_booking_invite(tok); ok := false; exception when others then ok := sqlerrm like '%expired%'; end;
  results := results || jsonb_build_object('step', '20 expired token rejected', 'pass', ok);

  perform set_config('request.jwt.claims', json_build_object('sub', c_id, 'role', 'authenticated', 'email', 'conn-customer@example.invalid')::text, true);
  select i.token, i.invite_id into tok, inv from public.create_booking_invite(b_id) i;
  perform public.revoke_booking_invite(inv);
  perform set_config('request.jwt.claims', json_build_object('sub', o_id, 'role', 'authenticated', 'email', 'conn-outsider@example.invalid')::text, true);
  begin perform public.accept_booking_invite(tok); ok := false; exception when others then ok := sqlerrm like '%cancelled%'; end;
  results := results || jsonb_build_object('step', '21 revoked token rejected', 'pass', ok);

  -- Removal.
  perform set_config('request.jwt.claims', json_build_object('sub', c_id, 'role', 'authenticated', 'email', 'conn-customer@example.invalid')::text, true);
  perform public.remove_booking_member(b_id, m_id);
  perform set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated', 'email', 'conn-member@example.invalid')::text, true);
  select count(*) into n from public.member_booking(b_id);
  results := results || jsonb_build_object('step', '22 removed member cannot read booking', 'pass', n = 0);
  select count(*) into n from public.conversation_context(conv);
  results := results || jsonb_build_object('step', '23 removed member loses thread', 'pass', n = 0);
  begin
    insert into public.messages (conversation_id, sender_email, provider_id, content) values (conv, 'conn-member@example.invalid', sp_id, 'still here?');
    ok := false;
  exception when others then ok := true; end;
  results := results || jsonb_build_object('step', '24 removed member cannot write', 'pass', ok);

  -- An invite sent to an address needs that address, confirmed.
  perform set_config('request.jwt.claims', json_build_object('sub', c_id, 'role', 'authenticated', 'email', 'conn-customer@example.invalid')::text, true);
  select i.token, i.invite_id into tok, inv from public.create_booking_invite(b_id, 'conn-outsider@example.invalid') i;
  perform set_config('request.jwt.claims', json_build_object('sub', o_id, 'role', 'authenticated', 'email', 'conn-outsider@example.invalid')::text, true);
  select p.status into s from public.preview_booking_invite(tok) p;
  results := results || jsonb_build_object('step', '25 unconfirmed address: preview shows no details', 'pass', s = 'wrong_email', 'got', s);
  begin perform public.accept_booking_invite(tok); ok := false; exception when others then ok := true; end;
  results := results || jsonb_build_object('step', '26 unconfirmed address cannot accept', 'pass', ok);
  execute 'reset role';
  update auth.users set email_confirmed_at = now() where id = o_id;
  execute 'set local role authenticated';
  results := results || jsonb_build_object('step', '27 confirmed address accepts', 'pass', public.accept_booking_invite(tok) = b_id);

  -- A cancelled booking ends a member's access to the thread.
  execute 'reset role';
  update public.bookings set status = 'cancelled' where id = b_id;
  execute 'set local role authenticated';
  select count(*) into n from public.conversation_messages(conv);
  results := results || jsonb_build_object('step', '28 cancelled booking: member reads nothing', 'pass', n = 0, 'got', n);
  begin
    insert into public.messages (conversation_id, sender_email, provider_id, content) values (conv, 'conn-outsider@example.invalid', sp_id, 'hello?');
    ok := false;
  exception when others then ok := true; end;
  results := results || jsonb_build_object('step', '29 cancelled booking: member cannot write', 'pass', ok);

  -- The vendor can remove a member.
  perform set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated', 'email', 'conn-vendor@example.invalid')::text, true);
  begin perform public.remove_booking_member(b_id, o_id); ok := true; exception when others then ok := false; s := sqlerrm; end;
  results := results || jsonb_build_object('step', '30 vendor removes a member', 'pass', ok, 'got', s);

  execute 'reset role';
  select count(*) into failed from jsonb_array_elements(results) r where not (r ->> 'pass')::boolean;
  for s in select r::text from jsonb_array_elements(results) r loop raise notice '%', s; end loop;
  if failed > 0 then raise exception 'booking connections regression: % step(s) failed', failed; end if;
  raise notice 'booking connections regression: all % steps passed', jsonb_array_length(results);
end;
$$;
