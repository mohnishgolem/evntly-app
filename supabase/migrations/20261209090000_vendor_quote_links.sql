-- "Send an Evntly quote" links (spec docs/product/vendor-quote-link.md,
-- approved by Sai 4 Dec 2026 with D1-D5 as recommended).
--
-- NOT APPLIED. Sai applies it (staging first) after QA/security review.
--
-- A live vendor sends their own enquirer (Instagram DM, email, text) a
-- private link to an itemised quote. The customer opens it without an
-- account; saving or accepting needs a verified Evntly account, and turns
-- the link into an ordinary quote request in `quoted` status, accepted
-- through the existing accept_quote.
--
-- 1. vendor_quote_links: service role only (RLS on, no policies, no grants
--    to anon/authenticated). Only the SHA-256 of the link token is stored.
--    No customer email or phone is stored (an optional first name only,
--    display only, <= 40 chars). Status machine: active -> claimed /
--    withdrawn / expired; nothing leaves claimed, withdrawn or expired.
--    expires_at = the earlier of 30 days and the start of the event day
--    (Sydney), set by trigger.
-- 2. vendor_quote_link_pilot: listings an admin ticked for QUOTE_LINKS=pilot.
--    Service role only (the admin action checks MFA first).
-- 3. claim_vendor_quote_link(token_hash, customer): SECURITY DEFINER,
--    service role only, search_path ''. Re-checks status, expiry, event
--    date, listing approved and not a sample, not the vendor's own account,
--    a verified email, blocks and the customer's legal acceptances, then
--    inserts ONE quote_requests row (status quoted, origin vendor_link,
--    share_source quote_link) and marks the link claimed. Single use.
-- 4. record_vendor_quote_link_view(token_hash): human views (the page
--    beacon; GET never writes). Service role only.
-- 5. quote_requests: share_source also allows 'quote_link' (still
--    write-once, lock_quote_share_source); origin 'vendor_link' and
--    share_source 'quote_link' can only be written by the service role
--    (customers can't fake a link quote). page_views.source allows
--    'quote_link' (the "see their profile" link on the quote page).
-- 6. pg_cron: links past expires_at are marked expired daily; unclaimed
--    links are deleted 30 days after they expire (as vendor_listing_drafts).
-- 7. admin_quote_link_funnel(p_days): created -> opened -> claimed ->
--    accepted -> booking confirmed -> completed, per vendor and category.
--    Admin + MFA only; internal_test_user_ids() excluded.
-- 8. set_quote_request_expiry: one exception to "7 days from now". A row
--    inserted by a privileged writer (claim_vendor_quote_link) with origin
--    vendor_link keeps the expires_at it was given (the link's), capped at
--    the event day. Every other insert and update is unchanged.
-- 9. lock_vendor_link_quote: on origin vendor_link rows, the price and
--    quote fields the customer saw can't change after the claim (admins
--    excepted). The vendor withdraws and sends a new link instead.
-- 10. admin_set_quote_link_pilot(listing, in_pilot, admin): the pilot tick
--    and its admin_audit_log row in one transaction. Service role only;
--    p_admin must be a users row with role 'admin'.
--
-- Rollback: supabase/rollbacks/20261209090000_vendor_quote_links.down.sql

-- 1 ---------------------------------------------------------------------------
create table if not exists public.vendor_quote_links (
  id uuid primary key default gen_random_uuid(),
  vendor_id text not null references public.service_providers (id) on delete cascade,
  vendor_user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  customer_first_name text check (customer_first_name is null or char_length(btrim(customer_first_name)) between 1 and 40),
  -- Event basics (the same limits as quoteDraftSchema).
  event_type text not null check (char_length(btrim(event_type)) between 1 and 80),
  event_date date not null,
  suburb text not null check (char_length(btrim(suburb)) between 1 and 200),
  estimated_guests integer not null check (estimated_guests between 1 and 100000),
  estimated_hours numeric check (estimated_hours is null or (estimated_hours >= 0 and estimated_hours <= 240)),
  -- The quote (the same checks as quote_requests and quoteReplySchema).
  quoted_amount numeric not null check (quoted_amount > 0 and quoted_amount <= 1000000),
  coverage_hours numeric check (coverage_hours is null or (coverage_hours > 0 and coverage_hours <= 72)),
  travel_fee_cents integer check (travel_fee_cents is null or travel_fee_cents >= 0),
  inclusions text[] not null default '{}' check (cardinality(inclusions) <= 20),
  delivery_days integer check (delivery_days is null or delivery_days between 0 and 365),
  deposit_cents integer check (deposit_cents is null or deposit_cents >= 0),
  cancellation_terms text check (cancellation_terms is null or char_length(cancellation_terms) <= 2000),
  service_description text check (service_description is null or char_length(service_description) <= 2000),
  vendor_note text check (vendor_note is null or char_length(vendor_note) <= 5000),
  status text not null default 'active' check (status in ('active', 'claimed', 'withdrawn', 'expired')),
  first_viewed_at timestamptz,
  view_count integer not null default 0 check (view_count >= 0),
  claimed_at timestamptz,
  claimed_by uuid references auth.users (id) on delete set null,
  quote_request_id text references public.quote_requests (id) on delete set null,
  -- Soft self-dealing flag (never a block): the claimant's email domain is
  -- the vendor's own business domain.
  claimant_flag text check (claimant_flag is null or claimant_flag = 'same_email_domain'),
  withdrawn_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint vendor_quote_links_amounts check (
    (travel_fee_cents is null or travel_fee_cents::numeric <= quoted_amount * 100)
    and (deposit_cents is null or deposit_cents::numeric <= quoted_amount * 100)
  ),
  constraint vendor_quote_links_claimed check (status <> 'claimed' or claimed_at is not null)
);

create index if not exists vendor_quote_links_vendor_idx on public.vendor_quote_links (vendor_id, created_at desc);
create index if not exists vendor_quote_links_expiry_idx on public.vendor_quote_links (expires_at) where status in ('active', 'withdrawn', 'expired');
create index if not exists vendor_quote_links_quote_idx on public.vendor_quote_links (quote_request_id) where quote_request_id is not null;

alter table public.vendor_quote_links enable row level security;
revoke all on public.vendor_quote_links from public, anon, authenticated;

-- Expiry on insert; the status machine and write-once claim on update.
create or replace function public.vendor_quote_links_guard()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.event_date is null or new.event_date <= (now() at time zone 'Australia/Sydney')::date then
      raise exception 'Pick an event date from tomorrow onwards' using errcode = 'check_violation';
    end if;
    new.status := 'active';
    new.view_count := 0;
    new.first_viewed_at := null;
    new.claimed_at := null;
    new.claimed_by := null;
    new.quote_request_id := null;
    new.claimant_flag := null;
    new.withdrawn_at := null;
    new.created_at := now();
    new.expires_at := least(now() + interval '30 days', new.event_date::timestamp at time zone 'Australia/Sydney');
    return new;
  end if;

  -- The quote itself never changes once sent: withdraw and send a new one.
  if row(new.vendor_id, new.vendor_user_id, new.token_hash, new.customer_first_name, new.event_type, new.event_date, new.suburb,
         new.estimated_guests, new.estimated_hours, new.quoted_amount, new.coverage_hours, new.travel_fee_cents, new.inclusions,
         new.delivery_days, new.deposit_cents, new.cancellation_terms, new.service_description, new.vendor_note,
         new.expires_at, new.created_at)
     is distinct from
     row(old.vendor_id, old.vendor_user_id, old.token_hash, old.customer_first_name, old.event_type, old.event_date, old.suburb,
         old.estimated_guests, old.estimated_hours, old.quoted_amount, old.coverage_hours, old.travel_fee_cents, old.inclusions,
         old.delivery_days, old.deposit_cents, old.cancellation_terms, old.service_description, old.vendor_note,
         old.expires_at, old.created_at) then
    raise exception 'A sent quote link can''t be edited. Withdraw it and send a new one.';
  end if;
  if new.status is distinct from old.status and old.status <> 'active' then
    raise exception 'This quote link is already %', old.status;
  end if;
  if old.claimed_at is not null and (new.claimed_at is distinct from old.claimed_at or new.claimed_by is distinct from old.claimed_by
       or new.claimant_flag is distinct from old.claimant_flag
       or (new.quote_request_id is distinct from old.quote_request_id and new.quote_request_id is not null)) then
    raise exception 'A claimed quote link can''t be changed';
  end if;
  if new.status = 'claimed' and new.claimed_at is null then
    raise exception 'A claimed link needs claimed_at';
  end if;
  if new.status = 'withdrawn' and old.status <> 'withdrawn' then
    new.withdrawn_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.vendor_quote_links_guard() from public, anon, authenticated;

drop trigger if exists vendor_quote_links_guard on public.vendor_quote_links;
create trigger vendor_quote_links_guard before insert or update on public.vendor_quote_links
  for each row execute function public.vendor_quote_links_guard();

-- 2 ---------------------------------------------------------------------------
create table if not exists public.vendor_quote_link_pilot (
  vendor_id text primary key references public.service_providers (id) on delete cascade,
  added_by uuid references auth.users (id) on delete set null,
  added_at timestamptz not null default now()
);
alter table public.vendor_quote_link_pilot enable row level security;
revoke all on public.vendor_quote_link_pilot from public, anon, authenticated;

-- 3 ---------------------------------------------------------------------------
-- Results: claimed | already_yours | not_found | taken | withdrawn | expired
--          | event_passed | unavailable | own_listing | unverified | legal_required
--          | open_request
create or replace function public.claim_vendor_quote_link(p_token_hash text, p_customer uuid)
returns table (result text, quote_request_id text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  l public.vendor_quote_links;
  v record;
  c record;
  doc text;
  qid text;
  customer_domain text;
  vendor_domain text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_customer is null then
    return query select 'not_found'::text, null::text; return;
  end if;

  select * into l from public.vendor_quote_links where token_hash = p_token_hash for update;
  if not found then return query select 'not_found'::text, null::text; return; end if;

  if l.status = 'claimed' then
    if l.claimed_by = p_customer then return query select 'already_yours'::text, l.quote_request_id; return; end if;
    return query select 'taken'::text, null::text; return;
  end if;
  if l.status = 'withdrawn' then return query select 'withdrawn'::text, null::text; return; end if;
  if l.status = 'expired' or l.expires_at <= now() then return query select 'expired'::text, null::text; return; end if;
  if l.event_date <= (now() at time zone 'Australia/Sydney')::date then
    return query select 'event_passed'::text, null::text; return;
  end if;

  select sp.status, sp.is_demo, sp.owner_user_id, sp.owner_email into v from public.service_providers sp where sp.id = l.vendor_id;
  if not found or v.status is distinct from 'approved' or coalesce(v.is_demo, false) then
    return query select 'unavailable'::text, null::text; return;
  end if;
  -- Same rule as no_self_quote_requests: never the vendor's own account.
  if p_customer = l.vendor_user_id or p_customer = v.owner_user_id then
    return query select 'own_listing'::text, null::text; return;
  end if;

  select au.email, au.email_confirmed_at, au.raw_user_meta_data into c from auth.users au where au.id = p_customer;
  if not found or c.email is null or c.email_confirmed_at is null then
    return query select 'unverified'::text, null::text; return;
  end if;
  if public.is_blocked_between_ids(p_customer, v.owner_user_id) then
    return query select 'unavailable'::text, null::text; return;
  end if;
  -- The customer documents enforce_legal_acceptance asks for on a normal
  -- quote request (it can't see the customer here: auth.uid() is empty).
  foreach doc in array array['customer_terms', 'privacy_policy', 'cancellation_policy'] loop
    if not public.has_current_legal_acceptance(p_customer::text, doc) then
      return query select 'legal_required'::text, null::text; return;
    end if;
  end loop;

  -- Same rule as a normal request: one open request per vendor and date.
  if exists (
    select 1 from public.quote_requests q
    where q.vendor_id = l.vendor_id and q.event_date = l.event_date and q.status in ('pending', 'quoted')
      and (q.expires_at is null or q.expires_at > now()) -- past its date = expired, even before the sweep
      and (q.client_user_id = p_customer or lower(q.client_email) = lower(c.email))
  ) then
    return query select 'open_request'::text, null::text; return;
  end if;

  -- fill_quote_request_vendor still sets the vendor details and refuses
  -- unavailable dates; sync_user_ids fills both user ids from the emails;
  -- set_quote_request_expiry keeps the link's own expires_at (the date the
  -- page showed), see section 8.
  insert into public.quote_requests (
    vendor_id, client_email, client_name, event_date, event_type, location, estimated_guests, estimated_hours,
    budget_range, status, quoted_amount, vendor_note, coverage_hours, travel_fee_cents, inclusions, delivery_days,
    deposit_cents, cancellation_terms, service_description, origin, share_source, expires_at
  ) values (
    l.vendor_id, c.email,
    coalesce(nullif(btrim(coalesce(c.raw_user_meta_data ->> 'full_name', '')), ''), l.customer_first_name),
    l.event_date, l.event_type, l.suburb, l.estimated_guests, l.estimated_hours,
    'Vendor quote', 'quoted', l.quoted_amount, l.vendor_note, l.coverage_hours, l.travel_fee_cents, l.inclusions, l.delivery_days,
    l.deposit_cents, l.cancellation_terms, l.service_description, 'vendor_link', 'quote_link', l.expires_at
  )
  returning id into qid;

  customer_domain := lower(split_part(c.email, '@', 2));
  vendor_domain := lower(split_part(coalesce(v.owner_email, ''), '@', 2));

  update public.vendor_quote_links
  set status = 'claimed', claimed_at = now(), claimed_by = p_customer, quote_request_id = qid,
      claimant_flag = case
        when customer_domain <> '' and customer_domain = vendor_domain
             and customer_domain not in ('gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'live.com.au',
                                         'icloud.com', 'me.com', 'yahoo.com', 'yahoo.com.au', 'bigpond.com', 'bigpond.net.au', 'optusnet.com.au')
        then 'same_email_domain' end
  where id = l.id;

  return query select 'claimed'::text, qid;
end;
$$;
revoke all on function public.claim_vendor_quote_link(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_vendor_quote_link(text, uuid) to service_role;

-- 4 ---------------------------------------------------------------------------
create or replace function public.record_vendor_quote_link_view(p_token_hash text)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.vendor_quote_links
  set view_count = view_count + 1, first_viewed_at = coalesce(first_viewed_at, now())
  where token_hash = p_token_hash and view_count < 100000;
$$;
revoke all on function public.record_vendor_quote_link_view(text) from public, anon, authenticated;
grant execute on function public.record_vendor_quote_link_view(text) to service_role;

-- 5 ---------------------------------------------------------------------------
alter table public.quote_requests drop constraint if exists quote_requests_share_source_check;
alter table public.quote_requests add constraint quote_requests_share_source_check
  check (share_source is null or share_source in ('share_story', 'share_link', 'share_qr', 'quote_link'));

-- Same as 20261025090000_smart_matching_mvp2 plus the vendor-link guard.
create or replace function public.guard_quote_requests_insert()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if public.is_privileged_writer() or public.is_admin() then return new; end if;
  -- Only claim_vendor_quote_link writes link quotes.
  if new.origin = 'vendor_link' or new.share_source = 'quote_link' then
    raise exception 'Not authorized to create this quote request';
  end if;
  new.status := 'pending';
  new.quoted_amount := null;
  new.vendor_note := null;
  new.booking_id := null;
  new.stripe_session_id := null;
  new.match_score := null;
  new.match_reason := null;
  new.service_description := null;
  new.coverage_hours := null;
  new.travel_fee_cents := null;
  new.inclusions := '{}';
  new.delivery_days := null;
  new.deposit_cents := null;
  new.cancellation_terms := null;
  if (select count(*) from public.quote_requests q
      where q.client_user_id = auth.uid() and q.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many quote requests. Please try again later.';
  end if;
  return new;
end;
$function$;

alter table public.page_views drop constraint if exists page_views_source_check;
alter table public.page_views add constraint page_views_source_check check (
  source is null or source in (
    'instagram_bio', 'instagram_story', 'instagram_dm', 'waitlist_email', 'direct_outreach', 'meta_ads', 'referral', 'direct',
    'facebook_group', 'facebook_dm', 'email_outreach', 'share_story', 'share_link', 'share_qr', 'quote_link'
  )
);

-- 6 ---------------------------------------------------------------------------
create or replace function public.expire_vendor_quote_links()
returns void
language sql
security definer
set search_path to ''
as $$
  update public.vendor_quote_links set status = 'expired' where status = 'active' and expires_at <= now();
$$;
revoke all on function public.expire_vendor_quote_links() from public, anon, authenticated;

create or replace function public.purge_expired_vendor_quote_links()
returns void
language sql
security definer
set search_path to ''
as $$
  delete from public.vendor_quote_links where status <> 'claimed' and expires_at < now() - interval '30 days';
$$;
revoke all on function public.purge_expired_vendor_quote_links() from public, anon, authenticated;

select cron.schedule('expire-vendor-quote-links', '11 3 * * *', $$select public.expire_vendor_quote_links()$$);
select cron.schedule('purge-expired-vendor-quote-links', '29 3 * * *', $$select public.purge_expired_vendor_quote_links()$$);

-- 7 ---------------------------------------------------------------------------
create or replace function public.admin_quote_link_funnel(p_days integer default 30)
returns table (vendor_id text, vendor_name text, category text, created bigint, opened bigint, claimed bigint,
               accepted bigint, confirmed bigint, completed bigint, flagged bigint)
language sql
stable
security definer
set search_path to ''
as $$
  with since as (select now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365)) as t),
  tests as (select id from public.internal_test_user_ids() as id),
  links as (
    select l.*, q.status as quote_status, b.status as booking_status
    from public.vendor_quote_links l
    join public.service_providers sp on sp.id = l.vendor_id
    left join public.quote_requests q on q.id = l.quote_request_id
    left join public.bookings b on b.id = q.booking_id, since
    where l.created_at >= since.t
      and not coalesce(sp.is_demo, false)
      and l.vendor_user_id::text not in (select id from tests)
  ),
  real_claims as (
    select * from links where claimed_by is not null and claimed_by::text not in (select id from tests)
  )
  select sp.id, sp.name, sp.service_type,
    (select count(*) from links l where l.vendor_id = sp.id),
    (select count(*) from links l where l.vendor_id = sp.id and l.first_viewed_at is not null),
    (select count(*) from real_claims l where l.vendor_id = sp.id),
    (select count(*) from real_claims l where l.vendor_id = sp.id and l.quote_status = 'accepted'),
    (select count(*) from real_claims l where l.vendor_id = sp.id and l.booking_status in ('confirmed', 'completed')),
    (select count(*) from real_claims l where l.vendor_id = sp.id and l.booking_status = 'completed'),
    (select count(*) from real_claims l where l.vendor_id = sp.id and l.claimant_flag is not null)
  from public.service_providers sp
  where public.is_admin() and sp.id in (select distinct l.vendor_id from links l)
  order by sp.service_type, sp.name;
$$;
revoke all on function public.admin_quote_link_funnel(integer) from public, anon;
grant execute on function public.admin_quote_link_funnel(integer) to authenticated;

-- 8 ---------------------------------------------------------------------------
-- As in production (20261021090000_quote_event_date_in_future) plus the
-- vendor-link exception, on INSERT only.
create or replace function public.set_quote_request_expiry()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'INSERT' then
    if new.event_date is null
       or new.event_date <= (now() at time zone 'Australia/Sydney')::date then
      raise exception 'Pick an event date from tomorrow onwards'
        using errcode = 'check_violation';
    end if;
    if new.origin = 'vendor_link' and public.is_privileged_writer()
       and new.expires_at is not null and new.expires_at > now() then
      -- claim_vendor_quote_link: the accept-by date the quote page showed.
      new.expires_at := least(new.expires_at, new.event_date::timestamp at time zone 'Australia/Sydney');
    else
      new.expires_at := public.quote_expiry_for(now(), new.event_date);
    end if;
  elsif new.status = 'quoted' and old.status is distinct from 'quoted' then
    new.expires_at := public.quote_expiry_for(now(), new.event_date);
  else
    new.expires_at := old.expires_at;
  end if;
  return new;
end;
$function$;

-- 9 ---------------------------------------------------------------------------
create or replace function public.lock_vendor_link_quote()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if old.origin is distinct from 'vendor_link' or public.is_admin() then return new; end if;
  if row(new.quoted_amount, new.vendor_note, new.service_description, new.coverage_hours, new.travel_fee_cents,
         new.inclusions, new.delivery_days, new.deposit_cents, new.cancellation_terms, new.event_type, new.estimated_hours)
     is distinct from
     row(old.quoted_amount, old.vendor_note, old.service_description, old.coverage_hours, old.travel_fee_cents,
         old.inclusions, old.delivery_days, old.deposit_cents, old.cancellation_terms, old.event_type, old.estimated_hours) then
    raise exception 'This quote was sent as a quote link and can''t be changed. Withdraw it and send a new one.';
  end if;
  return new;
end;
$function$;

drop trigger if exists lock_vendor_link_quote on public.quote_requests;
create trigger lock_vendor_link_quote before update on public.quote_requests
  for each row execute function public.lock_vendor_link_quote();

-- 10 --------------------------------------------------------------------------
-- The pilot tick and its audit row in one transaction (the app checks admin
-- and MFA before calling it with the service role).
create or replace function public.admin_set_quote_link_pilot(p_vendor_id text, p_in_pilot boolean, p_admin uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if p_vendor_id is null or p_in_pilot is null or p_admin is null then
    raise exception 'Missing pilot details';
  end if;
  if not exists (select 1 from public.users u where u.id = p_admin::text and u.role = 'admin') then
    raise exception 'Not an admin';
  end if;
  if p_in_pilot then
    insert into public.vendor_quote_link_pilot (vendor_id, added_by) values (p_vendor_id, p_admin)
    on conflict (vendor_id) do update set added_by = excluded.added_by;
  else
    delete from public.vendor_quote_link_pilot where vendor_id = p_vendor_id;
  end if;
  insert into public.admin_audit_log (actor_user_id, action, target_table, target_id, new_value)
  values (p_admin, case when p_in_pilot then 'quote_link_pilot_added' else 'quote_link_pilot_removed' end,
          'vendor_quote_link_pilot', p_vendor_id, jsonb_build_object('in_pilot', p_in_pilot));
end;
$function$;
revoke all on function public.admin_set_quote_link_pilot(text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_quote_link_pilot(text, boolean, uuid) to service_role;
