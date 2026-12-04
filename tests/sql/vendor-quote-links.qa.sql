-- SQL regression for 20261209090000_vendor_quote_links against the LOCAL QA
-- database only (supabase_db_evntly-qa), inside one transaction that is
-- always rolled back. Never run against staging or production.
--
-- Run (from the repo root):
--   { echo 'begin;'; cat supabase/migrations/20261209090000_vendor_quote_links.sql tests/sql/vendor-quote-links.qa.sql; echo 'rollback;'; } > .qa-run.sql
--   docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < .qa-run.sql; rm .qa-run.sql
-- Any failed check stops with an ERROR (ON_ERROR_STOP); the last line
-- printed on success is "vendor_quote_links QA: all checks passed".
-- Synthetic accounts only (example.test).

-- Fixtures ------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at) values
  ('a0000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-vendor@harbourbeats.example.test', now(), '{"full_name":"Vendor Person"}', now(), now()),
  ('a0000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-jess@example.test', now(), '{"full_name":"Jess Customer"}', now(), now()),
  ('a0000000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-sam@example.test', now(), '{"full_name":"Sam Customer"}', now(), now()),
  ('a0000000-0000-4000-8000-0000000000c3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-unverified@example.test', null, '{}', now(), now()),
  ('a0000000-0000-4000-8000-0000000000c4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-noterms@example.test', now(), '{}', now(), now()),
  ('a0000000-0000-4000-8000-0000000000c5', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-other@harbourbeats.example.test', now(), '{}', now(), now()),
  ('a0000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-testvendor@example.test', now(), '{}', now(), now());

insert into public.users (id, email, role)
select au.id::text, au.email, case when au.email like 'ql-vendor%' or au.email like 'ql-testvendor%' then 'vendor' else 'customer' end
from auth.users au where au.id::text like 'a0000000-0000-4000-8000-%'
on conflict (id) do nothing;

insert into public.legal_consents (user_id, document, version, status, context)
select u.id::text, v.document, v.version, 'accepted', 'signup'
from auth.users u cross join public.legal_document_versions v
where u.id::text like 'a0000000-0000-4000-8000-%' and u.id <> 'a0000000-0000-4000-8000-0000000000c4'
  and v.document in ('customer_terms', 'privacy_policy', 'cancellation_policy', 'vendor_agreement', 'vendor_fee_schedule');

insert into public.service_providers (id, name, service_type, owner_user_id, owner_email, status, is_demo, abn) values
  ('b0000000-0000-4000-8000-0000000000b1', 'Harbour Beats', 'dj', 'a0000000-0000-4000-8000-0000000000a1', 'ql-vendor@harbourbeats.example.test', 'approved', false, '51824753556'),
  ('b0000000-0000-4000-8000-0000000000b2', 'Sample Sounds', 'dj', 'a0000000-0000-4000-8000-0000000000d1', 'ql-testvendor@example.test', 'approved', true, null),
  ('b0000000-0000-4000-8000-0000000000b3', 'Test Sounds', 'dj', 'a0000000-0000-4000-8000-0000000000d1', 'ql-testvendor@example.test', 'approved', false, '51824753556'),
  ('b0000000-0000-4000-8000-0000000000b4', 'Harbour Beats Two', 'dj', 'a0000000-0000-4000-8000-0000000000a1', 'ql-vendor@harbourbeats.example.test', 'suspended', false, '51824753556');

create temp table ql_tok (name text primary key, hash text);
insert into ql_tok values
  ('ok', encode(sha256('ql-ok'), 'hex')), ('accept', encode(sha256('ql-accept'), 'hex')), ('withdrawn', encode(sha256('ql-withdrawn'), 'hex')),
  ('expired', encode(sha256('ql-expired'), 'hex')), ('demo', encode(sha256('ql-demo'), 'hex')), ('suspended', encode(sha256('ql-suspended'), 'hex')),
  ('past', encode(sha256('ql-past'), 'hex')), ('testvendor', encode(sha256('ql-testvendor'), 'hex')), ('dup', encode(sha256('ql-dup'), 'hex'));

insert into public.vendor_quote_links (vendor_id, vendor_user_id, token_hash, customer_first_name, event_type, event_date, suburb, estimated_guests,
  quoted_amount, travel_fee_cents, deposit_cents, inclusions, cancellation_terms, vendor_note)
select case when t.name = 'demo' then 'b0000000-0000-4000-8000-0000000000b2' when t.name = 'testvendor' then 'b0000000-0000-4000-8000-0000000000b3'
            when t.name = 'suspended' then 'b0000000-0000-4000-8000-0000000000b4' else 'b0000000-0000-4000-8000-0000000000b1' end,
  case when t.name = 'testvendor' then 'a0000000-0000-4000-8000-0000000000d1'::uuid else 'a0000000-0000-4000-8000-0000000000a1'::uuid end,
  t.hash, 'Jess', 'Wedding', (now() at time zone 'Australia/Sydney')::date + 60, 'Mosman', 120,
  1800, 10000, 50000, array['5 hours', 'Lighting'], 'Deposit refundable up to 30 days before', 'Thanks for reaching out'
from ql_tok t;

-- 1. Table: service role only -----------------------------------------------
do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.vendor_quote_links'::regclass), 'RLS must be on';
  assert not exists (select 1 from pg_policies where tablename in ('vendor_quote_links', 'vendor_quote_link_pilot')), 'no policies';
  assert not has_table_privilege('anon', 'public.vendor_quote_links', 'select'), 'anon select';
  assert not has_table_privilege('authenticated', 'public.vendor_quote_links', 'select'), 'authenticated select';
  assert not has_table_privilege('authenticated', 'public.vendor_quote_links', 'insert'), 'authenticated insert';
  assert not has_table_privilege('authenticated', 'public.vendor_quote_links', 'update'), 'authenticated update';
  assert not has_table_privilege('authenticated', 'public.vendor_quote_link_pilot', 'select'), 'pilot select';
  assert not has_function_privilege('authenticated', 'public.claim_vendor_quote_link(text, uuid)', 'execute'), 'claim rpc authenticated';
  assert not has_function_privilege('anon', 'public.claim_vendor_quote_link(text, uuid)', 'execute'), 'claim rpc anon';
  assert has_function_privilege('service_role', 'public.claim_vendor_quote_link(text, uuid)', 'execute'), 'claim rpc service_role';
  assert not has_function_privilege('anon', 'public.record_vendor_quote_link_view(text)', 'execute'), 'view rpc anon';
  assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.claim_vendor_quote_link(text, uuid)'::regprocedure),
    'claim rpc must be SECURITY DEFINER with search_path ''''';
end $$;

-- As a signed-in customer, the table and the RPC are refused outright.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000c1","role":"authenticated","aal":"aal1"}', true);
do $$
begin
  begin perform 1 from public.vendor_quote_links; assert false, 'select allowed'; exception when insufficient_privilege then null; end;
  begin insert into public.vendor_quote_links (vendor_id, vendor_user_id, token_hash, event_type, event_date, suburb, estimated_guests, quoted_amount)
        values ('b0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000c1', repeat('a', 64), 'x', current_date + 9, 'x', 1, 1);
        assert false, 'insert allowed'; exception when insufficient_privilege then null; end;
  begin perform public.claim_vendor_quote_link(repeat('a', 64), 'a0000000-0000-4000-8000-0000000000c1'); assert false, 'rpc allowed';
        exception when insufficient_privilege then null; end;
  -- A customer can't fake a link quote with a normal insert.
  begin insert into public.quote_requests (vendor_id, client_email, event_date, location, estimated_guests, budget_range, status, origin)
        values ('b0000000-0000-4000-8000-0000000000b1', 'ql-jess@example.test', current_date + 30, 'Mosman', 10, 'x', 'pending', 'vendor_link');
        assert false, 'fake vendor_link insert allowed'; exception when others then assert sqlerrm like '%Not authorized%', sqlerrm; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$ begin
  begin perform 1 from public.vendor_quote_links; assert false, 'anon select allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 2. Insert rules: hash only, expiry, status machine ------------------------
do $$
declare l record;
begin
  begin insert into public.vendor_quote_links (vendor_id, vendor_user_id, token_hash, event_type, event_date, suburb, estimated_guests, quoted_amount)
        values ('b0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000a1', 'plain-token', 'x', current_date + 9, 'x', 1, 1);
        assert false, 'plain token accepted'; exception when check_violation then null; end;
  begin insert into public.vendor_quote_links (vendor_id, vendor_user_id, token_hash, event_type, event_date, suburb, estimated_guests, quoted_amount)
        values ('b0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000a1', repeat('b', 64), 'x', (now() at time zone 'Australia/Sydney')::date, 'x', 1, 1);
        assert false, 'today accepted'; exception when check_violation then null; end;
  begin insert into public.vendor_quote_links (vendor_id, vendor_user_id, token_hash, event_type, event_date, suburb, estimated_guests, quoted_amount, deposit_cents)
        values ('b0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000a1', repeat('c', 64), 'x', current_date + 9, 'x', 1, 100, 10001);
        assert false, 'deposit over total accepted'; exception when check_violation then null; end;
  begin insert into public.vendor_quote_links (vendor_id, vendor_user_id, token_hash, customer_first_name, event_type, event_date, suburb, estimated_guests, quoted_amount)
        values ('b0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000a1', repeat('d', 64), repeat('J', 41), 'x', current_date + 9, 'x', 1, 100);
        assert false, '41-char name accepted'; exception when check_violation then null; end;

  select * into l from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'ok');
  assert l.status = 'active' and l.view_count = 0, 'starts active';
  assert l.expires_at between now() + interval '29 days 23 hours' and now() + interval '30 days 1 minute', 'expires in 30 days';
  -- Event in 5 days: expires at the start of the event day.
  insert into public.vendor_quote_links (vendor_id, vendor_user_id, token_hash, event_type, event_date, suburb, estimated_guests, quoted_amount)
    values ('b0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000a1', repeat('e', 64), 'x', (now() at time zone 'Australia/Sydney')::date + 5, 'x', 1, 1)
    returning * into l;
  assert l.expires_at = (((now() at time zone 'Australia/Sydney')::date + 5)::timestamp at time zone 'Australia/Sydney'), 'expires at event day';

  begin update public.vendor_quote_links set quoted_amount = 2 where id = l.id; assert false, 'edit allowed';
  exception when others then assert sqlerrm like '%can''t be edited%', sqlerrm; end;

  update public.vendor_quote_links set status = 'withdrawn' where token_hash = (select hash from ql_tok where name = 'withdrawn');
  assert (select withdrawn_at is not null from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'withdrawn')), 'withdrawn_at';
  begin update public.vendor_quote_links set status = 'active' where token_hash = (select hash from ql_tok where name = 'withdrawn'); assert false, 'withdrawn reopened';
  exception when others then assert sqlerrm like '%already withdrawn%', sqlerrm; end;
end $$;

-- Expired via the cron function; suspended listing; event already past.
update public.vendor_quote_links set status = 'expired' where token_hash = (select hash from ql_tok where name = 'expired');
alter table public.vendor_quote_links disable trigger vendor_quote_links_guard;
update public.vendor_quote_links set event_date = (now() at time zone 'Australia/Sydney')::date - 1, expires_at = now() + interval '1 day'
  where token_hash = (select hash from ql_tok where name = 'past');
alter table public.vendor_quote_links enable trigger vendor_quote_links_guard;

-- 3. Claim refusals ---------------------------------------------------------
do $$
declare r record;
begin
  select * into r from public.claim_vendor_quote_link(repeat('f', 64), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'not_found', 'unknown: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'withdrawn'), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'withdrawn', 'withdrawn: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'expired'), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'expired', 'expired: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'past'), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'event_passed', 'past: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'demo'), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'unavailable', 'demo: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'ok'), 'a0000000-0000-4000-8000-0000000000a1');
  assert r.result = 'own_listing', 'own: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'ok'), 'a0000000-0000-4000-8000-0000000000c3');
  assert r.result = 'unverified', 'unverified: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'ok'), 'a0000000-0000-4000-8000-0000000000c4');
  assert r.result = 'legal_required', 'no terms: ' || r.result;
  assert (select status from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'ok')) = 'active', 'refusals change nothing';
  -- A listing suspended after the link was sent (unapproved).
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'suspended'), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'unavailable', 'suspended: ' || r.result;
end $$;

-- 4. A claim creates exactly one quote request; second claim fails ----------
do $$
declare r record; q record; n int;
begin
  select count(*) into n from public.quote_requests where vendor_id = 'b0000000-0000-4000-8000-0000000000b1';
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'ok'), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'claimed' and r.quote_request_id is not null, 'claim: ' || r.result;
  assert (select count(*) from public.quote_requests where vendor_id = 'b0000000-0000-4000-8000-0000000000b1') = n + 1, 'exactly one row';
  select * into q from public.quote_requests where id = r.quote_request_id;
  assert q.status = 'quoted' and q.origin = 'vendor_link' and q.share_source = 'quote_link', 'row shape';
  assert q.quoted_amount = 1800 and q.deposit_cents = 50000 and q.travel_fee_cents = 10000 and q.inclusions = array['5 hours', 'Lighting'], 'figures';
  assert q.client_user_id = 'a0000000-0000-4000-8000-0000000000c1' and q.vendor_user_id = 'a0000000-0000-4000-8000-0000000000a1', 'user ids synced';
  assert q.vendor_name = 'Harbour Beats' and q.service_type = 'dj' and q.client_name = 'Jess Customer', 'vendor filled by trigger';
  -- S2: the accept-by date the page showed (the link's), not "7 days from now".
  assert q.expires_at = (select expires_at from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'ok')),
    format('quote keeps the link expiry: %s', q.expires_at);
  assert q.expires_at > now() + interval '29 days', 'longer than the usual 7 days';
  assert (select status = 'claimed' and claimed_by = 'a0000000-0000-4000-8000-0000000000c1' and quote_request_id = r.quote_request_id and claimant_flag is null
          from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'ok')), 'link claimed';

  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'ok'), 'a0000000-0000-4000-8000-0000000000c2');
  assert r.result = 'taken' and r.quote_request_id is null, 'second claim: ' || r.result;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'ok'), 'a0000000-0000-4000-8000-0000000000c1');
  assert r.result = 'already_yours', 'repeat claim by the same customer: ' || r.result;
  assert (select count(*) from public.quote_requests where vendor_id = 'b0000000-0000-4000-8000-0000000000b1') = n + 1, 'still one row';

  begin update public.vendor_quote_links set status = 'withdrawn' where token_hash = (select hash from ql_tok where name = 'ok'); assert false, 'claimed withdrawn';
  exception when others then assert sqlerrm like '%already claimed%', sqlerrm; end;

  -- N1: the price and quote fields are locked once claimed, even for the service role.
  begin update public.quote_requests set quoted_amount = 900 where id = r.quote_request_id; assert false, 'link quote price changed';
  exception when others then assert sqlerrm like '%sent as a quote link%', sqlerrm; end;
  begin update public.quote_requests set inclusions = array['Nothing'] where id = (select quote_request_id from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'ok'));
        assert false, 'link quote inclusions changed';
  exception when others then assert sqlerrm like '%sent as a quote link%', sqlerrm; end;
end $$;

-- N1 as the vendor's own session too.
select set_config('ql.qid', (select quote_request_id from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'ok')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000a1', true);
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
do $$
begin
  update public.quote_requests set quoted_amount = 900, vendor_note = 'cheaper now' where id = current_setting('ql.qid');
  assert false, 'vendor re-priced a link quote';
exception when others then assert sqlerrm like '%sent as a quote link%', sqlerrm;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

-- N3: one open request per vendor and date, as for a normal request. S2: a
-- normal insert still gets the usual 7 days.
do $$
declare r record; q record;
begin
  insert into public.quote_requests (vendor_id, client_email, event_date, location, estimated_guests, budget_range, status)
    values ('b0000000-0000-4000-8000-0000000000b1', 'ql-sam@example.test', (now() at time zone 'Australia/Sydney')::date + 60, 'Mosman', 80, '$1-2k', 'pending')
    returning * into q;
  assert q.expires_at <= now() + interval '7 days 1 minute', format('normal request keeps 7 days: %s', q.expires_at);
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'dup'), 'a0000000-0000-4000-8000-0000000000c2');
  assert r.result = 'open_request' and r.quote_request_id is null, 'open request: ' || r.result;
  assert (select status from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'dup')) = 'active', 'link still active';
  -- N10: once that request is past its date (not yet swept), it no longer blocks.
  alter table public.quote_requests disable trigger trg_quote_requests_set_expiry;
  update public.quote_requests set expires_at = now() - interval '1 minute' where id = q.id;
  alter table public.quote_requests enable trigger trg_quote_requests_set_expiry;
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'dup'), 'a0000000-0000-4000-8000-0000000000c2');
  assert r.result = 'claimed', 'time-expired request ignored: ' || r.result;
  -- A vendor_link insert by a privileged writer without a usable expiry falls back to 7 days.
  insert into public.quote_requests (vendor_id, client_email, event_date, location, estimated_guests, budget_range, status, origin, expires_at)
    values ('b0000000-0000-4000-8000-0000000000b1', 'ql-other@harbourbeats.example.test', (now() at time zone 'Australia/Sydney')::date + 61, 'Mosman', 80, 'Vendor quote', 'quoted', 'vendor_link', now() - interval '1 day')
    returning * into q;
  assert q.expires_at > now() and q.expires_at <= now() + interval '7 days 1 minute', format('stale expiry ignored: %s', q.expires_at);
end $$;

-- share_source stays write-once for the customer.
select set_config('ql.qid', (select quote_request_id from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'ok')), true);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000c1', true);
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000c1","role":"authenticated","aal":"aal1"}', true);
do $$
begin
  update public.quote_requests set share_source = null where origin = 'vendor_link' and client_user_id = 'a0000000-0000-4000-8000-0000000000c1';
  assert false, 'share_source changed';
exception when others then assert sqlerrm like '%share_source cannot be changed%', sqlerrm;
end $$;

-- 5. accept_quote works on it unchanged (the customer's own session) --------
do $$
declare qid text; bid text;
begin
  qid := current_setting('ql.qid');
  bid := public.accept_quote(qid);
  assert bid is not null, 'booking created';
  assert (select status from public.quote_requests where id = qid) = 'accepted', 'accepted';
  assert (select status from public.bookings where id = bid) = 'pending', 'booking pending vendor confirmation';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

-- Soft flag: claimant on the vendor's own business domain (not a block).
do $$
declare r record;
begin
  select * into r from public.claim_vendor_quote_link((select hash from ql_tok where name = 'accept'), 'a0000000-0000-4000-8000-0000000000c5');
  assert r.result = 'claimed', 'same-domain claim allowed: ' || r.result;
  assert (select claimant_flag from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'accept')) = 'same_email_domain', 'flagged';
end $$;

-- 6. Views, expiry and purge ------------------------------------------------
do $$
begin
  perform public.record_vendor_quote_link_view((select hash from ql_tok where name = 'withdrawn'));
  perform public.record_vendor_quote_link_view((select hash from ql_tok where name = 'withdrawn'));
  assert (select view_count = 2 and first_viewed_at is not null from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'withdrawn')), 'views';
  assert exists (select 1 from cron.job where jobname = 'expire-vendor-quote-links' and schedule = '11 3 * * *'), 'expiry job';
  assert exists (select 1 from cron.job where jobname = 'purge-expired-vendor-quote-links' and schedule = '29 3 * * *'), 'purge job';
end $$;
alter table public.vendor_quote_links disable trigger vendor_quote_links_guard;
update public.vendor_quote_links set expires_at = now() - interval '1 minute' where token_hash = (select hash from ql_tok where name = 'testvendor');
update public.vendor_quote_links set expires_at = now() - interval '31 days' where token_hash in (select hash from ql_tok where name in ('withdrawn', 'accept'));
alter table public.vendor_quote_links enable trigger vendor_quote_links_guard;
select public.expire_vendor_quote_links();
select public.purge_expired_vendor_quote_links();
do $$
begin
  assert (select status from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'testvendor')) = 'expired', 'expired by job';
  assert not exists (select 1 from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'withdrawn')), 'old withdrawn purged';
  assert exists (select 1 from public.vendor_quote_links where token_hash = (select hash from ql_tok where name = 'accept')), 'claimed kept';
end $$;

-- 7. Admin funnel: admin + MFA only, test accounts excluded ----------------
do $$
declare admin_id text;
begin
  select id into admin_id from public.users where role = 'admin' limit 1;
  if admin_id is null then
    insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
      values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ql-admin@example.test', now(), now(), now());
    insert into public.users (id, email, role) values ('a0000000-0000-4000-8000-00000000000a', 'ql-admin@example.test', 'admin')
      on conflict (id) do update set role = 'admin';
    admin_id := 'a0000000-0000-4000-8000-00000000000a';
  end if;
  perform set_config('ql.admin', admin_id, true);
end $$;
select set_config('request.jwt.claim.sub', current_setting('ql.admin'), true);
select set_config('request.jwt.claims', json_build_object('sub', current_setting('ql.admin'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;
do $$
declare f record;
begin
  select * into f from public.admin_quote_link_funnel(30) where vendor_id = 'b0000000-0000-4000-8000-0000000000b1';
  assert f.created = 6 and f.opened = 0, format('created/opened %s/%s', f.created, f.opened);
  assert f.claimed = 3 and f.accepted = 1 and f.confirmed = 0 and f.completed = 0 and f.flagged = 1,
    format('claimed %s accepted %s flagged %s', f.claimed, f.accepted, f.flagged);
  assert not exists (select 1 from public.admin_quote_link_funnel(30) where vendor_id in ('b0000000-0000-4000-8000-0000000000b2', 'b0000000-0000-4000-8000-0000000000b3')),
    'sample and test vendors excluded';
end $$;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('ql.admin'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
do $$ begin assert not exists (select 1 from public.admin_quote_link_funnel(30)), 'admin without MFA sees nothing'; end $$;
select set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000c1', true);
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
do $$ begin assert not exists (select 1 from public.admin_quote_link_funnel(30)), 'customer sees nothing'; end $$;
reset role;
set local role anon;
do $$ begin
  begin perform public.admin_quote_link_funnel(30); assert false, 'anon funnel'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 8. Constraints for the new sources ----------------------------------------
do $$
begin
  insert into public.page_views (kind, visitor_id, vendor_id, source) values ('vendor', 'ql-visitor-1', 'b0000000-0000-4000-8000-0000000000b1', 'quote_link');
  begin insert into public.page_views (kind, visitor_id, source) values ('vendor', 'ql-visitor-2', 'made_up'); assert false, 'bad source';
  exception when check_violation then null; end;
end $$;

-- 9. Pilot tick and its audit row in one call (S5) --------------------------
do $$
declare n int;
begin
  assert not has_function_privilege('authenticated', 'public.admin_set_quote_link_pilot(text, boolean, uuid)', 'execute'), 'pilot rpc authenticated';
  assert not has_function_privilege('anon', 'public.admin_set_quote_link_pilot(text, boolean, uuid)', 'execute'), 'pilot rpc anon';
  assert has_function_privilege('service_role', 'public.admin_set_quote_link_pilot(text, boolean, uuid)', 'execute'), 'pilot rpc service_role';
  select count(*) into n from public.admin_audit_log where target_id = 'b0000000-0000-4000-8000-0000000000b1';
  perform public.admin_set_quote_link_pilot('b0000000-0000-4000-8000-0000000000b1', true, current_setting('ql.admin')::uuid);
  assert exists (select 1 from public.vendor_quote_link_pilot where vendor_id = 'b0000000-0000-4000-8000-0000000000b1'), 'in pilot';
  assert exists (select 1 from public.admin_audit_log where target_id = 'b0000000-0000-4000-8000-0000000000b1' and action = 'quote_link_pilot_added'
                 and actor_user_id = current_setting('ql.admin')::uuid and target_table = 'vendor_quote_link_pilot'), 'audit row for add';
  perform public.admin_set_quote_link_pilot('b0000000-0000-4000-8000-0000000000b1', false, current_setting('ql.admin')::uuid);
  assert not exists (select 1 from public.vendor_quote_link_pilot where vendor_id = 'b0000000-0000-4000-8000-0000000000b1'), 'out of pilot';
  assert (select count(*) from public.admin_audit_log where target_id = 'b0000000-0000-4000-8000-0000000000b1') = n + 2, 'one audit row per change';
  -- N11: the admin id must belong to an admin.
  begin
    perform public.admin_set_quote_link_pilot('b0000000-0000-4000-8000-0000000000b1', true, 'a0000000-0000-4000-8000-0000000000c1');
    assert false, 'customer id accepted as admin';
  exception when others then assert sqlerrm like '%Not an admin%', sqlerrm; end;
  -- No pilot change without its audit row: a failing audit insert undoes the tick.
  begin
    perform public.admin_set_quote_link_pilot('b0000000-0000-4000-8000-0000000000b1', true, null);
    assert false, 'null admin accepted';
  exception when others then assert sqlerrm like '%Missing pilot details%', sqlerrm; end;
  assert not exists (select 1 from public.vendor_quote_link_pilot where vendor_id = 'b0000000-0000-4000-8000-0000000000b1'), 'nothing half-written';
end $$;

select 'vendor_quote_links QA: all checks passed';
