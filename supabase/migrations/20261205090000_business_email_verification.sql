-- Business-domain email verification for claimed prepared listings (Dec 2026).
--
-- NOT APPLIED. Needs Sai's approval. Depends on 20261201100000.
-- App feature flag CLAIM_BUSINESS_EMAIL_VERIFY stays OFF until this is
-- applied and verified (see the release handover).
--
-- Sai's rule: a published email address or a matching domain alone NEVER
-- establishes ownership. Automatic verification needs ALL of:
--   1. a trusted business email the admin recorded at prepare time, with the
--      page on the business's OFFICIAL website where it is published
--      (frozen once the draft is claimed);
--   2. a high-confidence identity match: the email's domain is the official
--      website's domain, the evidence page is on that website, and the domain
--      is not a shared/personal mail provider (gmail, outlook, bigpond…);
--   3. duplicate checks: no other claim, no other listing's account and no
--      do-not-contact record uses that domain;
--   4. a successful challenge through that address: a one-time code sent to
--      it (only when the claimant asks; 30 min; 3 sends; 5 tries shared with
--      the channel code), or the claimant signed up with exactly that address
--      (sign-up already proved they can read its mail).
-- Anything else stays with an admin (business_email_trust says why).
--
-- Rollback: supabase/rollbacks/20261205090000_business_email_verification.down.sql

create table if not exists public.shared_email_domains (
  domain text primary key check (domain = lower(domain) and domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$')
);
alter table public.shared_email_domains enable row level security;
revoke all on public.shared_email_domains from public, anon, authenticated;
insert into public.shared_email_domains (domain) values
  ('gmail.com'), ('googlemail.com'), ('outlook.com'), ('outlook.com.au'), ('hotmail.com'), ('hotmail.com.au'),
  ('live.com'), ('live.com.au'), ('msn.com'), ('yahoo.com'), ('yahoo.com.au'), ('ymail.com'), ('rocketmail.com'),
  ('icloud.com'), ('me.com'), ('mac.com'), ('aol.com'), ('protonmail.com'), ('proton.me'), ('pm.me'),
  ('bigpond.com'), ('bigpond.net.au'), ('bigpond.com.au'), ('telstra.com'), ('optusnet.com.au'), ('tpg.com.au'),
  ('iinet.net.au'), ('internode.on.net'), ('dodo.com.au'), ('westnet.com.au'), ('aapt.net.au'),
  ('zoho.com'), ('gmx.com'), ('gmx.net'), ('mail.com'), ('fastmail.com'), ('hey.com'), ('yandex.com'), ('qq.com')
on conflict do nothing;

alter table public.vendor_listing_drafts
  add column if not exists business_email text
    check (business_email is null or (char_length(business_email) <= 254 and business_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  add column if not exists business_email_evidence_url text
    check (business_email_evidence_url is null or (char_length(business_email_evidence_url) <= 500 and business_email_evidence_url ~* '^https?://')),
  add column if not exists business_email_challenge_hash text check (business_email_challenge_hash ~ '^[0-9a-f]{64}$'),
  add column if not exists business_email_challenge_expires_at timestamptz,
  add column if not exists business_email_challenge_sends integer not null default 0 check (business_email_challenge_sends between 0 and 3);
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_business_email_evidence;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_business_email_evidence
  check ((business_email is null) = (business_email_evidence_url is null));

-- Helpers ------------------------------------------------------------------
create or replace function public.email_domain(e text)
returns text language sql immutable set search_path to '' as $$
  select nullif(lower(btrim(split_part(coalesce(e, ''), '@', 2))), '');
$$;

-- "https://www.Studio.com.au/contact?x" → "studio.com.au"
create or replace function public.url_host(u text)
returns text language sql immutable set search_path to '' as $$
  select nullif(regexp_replace(lower(regexp_replace(regexp_replace(btrim(coalesce(u, '')), '^[a-z]+://', '', 'i'), '[/:?#].*$', '')), '^www\.', ''), '');
$$;

-- Same site: equal, or one is a subdomain of the other (mail.studio.com.au ~ studio.com.au).
create or replace function public.same_site(a text, b text)
returns boolean language sql immutable set search_path to '' as $$
  select a is not null and b is not null and position('.' in a) > 0 and position('.' in b) > 0
     and (a = b or a like '%.' || b or b like '%.' || a);
$$;

-- Trust ----------------------------------------------------------------------
create or replace function public.business_email_trust(p_draft_id uuid)
returns table (trusted boolean, reason text)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
  dom text;
  site text;
  ev text;
begin
  select * into d from public.vendor_listing_drafts where id = p_draft_id;
  if not found or d.origin <> 'assisted' then return query select false, 'not a prepared draft'; return; end if;
  if d.business_email is null then return query select false, 'no business email recorded when it was prepared'; return; end if;
  dom := public.email_domain(d.business_email);
  site := public.url_host(d.prepared_identity ->> 'website');
  ev := public.url_host(d.business_email_evidence_url);
  if exists (select 1 from public.shared_email_domains s where s.domain = dom or dom like '%.' || s.domain) then
    return query select false, 'shared or personal email provider: check by hand'; return;
  end if;
  if site is null then return query select false, 'no official website on the prepared listing'; return; end if;
  if not public.same_site(dom, site) then return query select false, 'email domain doesn''t match the official website'; return; end if;
  if not public.same_site(ev, site) then return query select false, 'evidence page isn''t on the official website'; return; end if;
  if exists (
    select 1 from public.vendor_listing_drafts x
    where x.id <> d.id and x.claimed_at is not null and x.claimed_by is distinct from d.claimed_by
      and (public.same_site(public.email_domain(x.business_email), dom) or public.same_site(public.url_host(x.prepared_identity ->> 'website'), dom))
  ) then
    return query select false, 'another claim uses this business domain'; return;
  end if;
  if exists (
    select 1 from public.service_providers sp join auth.users u on u.id = sp.owner_user_id
    where not coalesce(sp.is_demo, false) and sp.owner_user_id is distinct from d.claimed_by and public.email_domain(u.email) = dom
  ) then
    return query select false, 'an existing listing''s account uses this domain'; return;
  end if;
  if exists (select 1 from public.vendor_prospects p where p.do_not_contact and public.email_domain(p.email) = dom) then
    return query select false, 'this domain is on the do-not-contact list'; return;
  end if;
  return query select true, 'business email published on the official website';
end;
$$;
revoke all on function public.business_email_trust(uuid) from public, anon, authenticated;
grant execute on function public.business_email_trust(uuid) to service_role;

-- Frozen once claimed; a claimed draft's challenge only moves forward -------
create or replace function public.guard_business_email()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if old.claimed_at is not null and (
       new.business_email is distinct from old.business_email
       or new.business_email_evidence_url is distinct from old.business_email_evidence_url) then
    raise exception 'The business email of a claimed draft can''t be changed.' using errcode = 'P0001';
  end if;
  if new.business_email is distinct from old.business_email and new.origin <> 'assisted' then
    raise exception 'Only prepared drafts carry a business email.' using errcode = 'P0001';
  end if;
  -- A released claim starts clean: the next claimant gets their own sends.
  if old.claimed_at is not null and new.claimed_at is null then
    new.business_email_challenge_hash := null;
    new.business_email_challenge_expires_at := null;
    new.business_email_challenge_sends := 0;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_business_email() from public, anon, authenticated;
drop trigger if exists trg_vendor_listing_drafts_business_email on public.vendor_listing_drafts;
create trigger trg_vendor_listing_drafts_business_email
  before update on public.vendor_listing_drafts
  for each row execute function public.guard_business_email();

-- The claimant's pending claim (row-locked) --------------------------------
create or replace function public.pending_claim_for(p_user_id uuid)
returns public.vendor_listing_drafts
language sql
security definer
set search_path to ''
as $$
  select * from public.vendor_listing_drafts
  where claimed_by = p_user_id and origin = 'assisted' and ownership_method in ('channel_code', 'email_review')
    and ownership_verified_at is null and ownership_rejected_at is null
  order by claimed_at desc limit 1
  for update;
$$;
revoke all on function public.pending_claim_for(uuid) from public, anon, authenticated;

-- Challenge: send ---------------------------------------------------------
-- The app makes the code, sends it to the returned address, and passes only
-- its SHA-256 here. Returns status: sent | untrusted | too_many | locked | none
create or replace function public.start_business_email_challenge(p_user_id uuid, p_code_hash text)
returns table (status text, email text, reason text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
  t record;
begin
  d := public.pending_claim_for(p_user_id);
  if d.id is null then return query select 'none', null::text, null::text; return; end if;
  if d.ownership_attempts >= 5 then return query select 'locked', null::text, null::text; return; end if;
  select * into t from public.business_email_trust(d.id);
  if not t.trusted then return query select 'untrusted', null::text, t.reason; return; end if;
  if d.business_email_challenge_sends >= 3 then return query select 'too_many', null::text, null::text; return; end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'A code hash is required.' using errcode = '22023'; end if;
  update public.vendor_listing_drafts
  set business_email_challenge_hash = p_code_hash, business_email_challenge_expires_at = now() + interval '30 minutes',
      business_email_challenge_sends = business_email_challenge_sends + 1, updated_at = now()
  where id = d.id;
  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (d.id, p_user_id, 'code_sent', 'business email challenge to ' || d.business_email);
  return query select 'sent', d.business_email, null::text;
end;
$$;
revoke all on function public.start_business_email_challenge(uuid, text) from public, anon, authenticated;
grant execute on function public.start_business_email_challenge(uuid, text) to service_role;

-- Challenge: check --------------------------------------------------------
-- Returns: verified | wrong | locked | expired | untrusted | none
create or replace function public.verify_business_email_code(p_user_id uuid, p_code_hash text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
  t record;
begin
  d := public.pending_claim_for(p_user_id);
  if d.id is null then return 'none'; end if;
  if d.ownership_attempts >= 5 then return 'locked'; end if;
  if d.business_email_challenge_hash is null or d.business_email_challenge_expires_at < now() then return 'expired'; end if;
  -- Re-checked now: a duplicate may have appeared since the code was sent.
  select * into t from public.business_email_trust(d.id);
  if not t.trusted then return 'untrusted'; end if;
  if p_code_hash is distinct from d.business_email_challenge_hash then
    update public.vendor_listing_drafts set ownership_attempts = ownership_attempts + 1, updated_at = now() where id = d.id;
    insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note) values (d.id, p_user_id, 'code_failed', 'business email code');
    return case when d.ownership_attempts + 1 >= 5 then 'locked' else 'wrong' end;
  end if;
  update public.vendor_listing_drafts
  set ownership_verified_at = now(), ownership_verified_by = p_user_id, business_email_challenge_hash = null,
      ownership_note = 'business email challenge passed: ' || d.business_email, updated_at = now()
  where id = d.id;
  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (d.id, p_user_id, 'ownership_verified', 'code sent to the trusted business email ' || d.business_email);
  return 'verified';
end;
$$;
revoke all on function public.verify_business_email_code(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_business_email_code(uuid, text) to service_role;

-- Sign-up with the trusted business email ------------------------------------
-- p_login_email must be the claimant's VERIFIED account email (the app passes
-- it only when email_confirmed_at is set). Returns: verified | no
create or replace function public.verify_by_business_email_login(p_user_id uuid, p_login_email text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  d public.vendor_listing_drafts;
  t record;
begin
  d := public.pending_claim_for(p_user_id);
  if d.id is null or d.business_email is null
     or lower(btrim(coalesce(p_login_email, ''))) <> lower(btrim(d.business_email))
     -- The account email must really be this user's (not just what the app says).
     or not exists (select 1 from auth.users u where u.id = p_user_id and lower(u.email) = lower(btrim(d.business_email))) then
    return 'no';
  end if;
  select * into t from public.business_email_trust(d.id);
  if not t.trusted then return 'no'; end if;
  update public.vendor_listing_drafts
  set ownership_verified_at = now(), ownership_verified_by = p_user_id,
      ownership_note = 'signed up with the trusted business email ' || d.business_email, updated_at = now()
  where id = d.id;
  insert into public.vendor_listing_draft_events (draft_id, actor_user_id, action, note)
  values (d.id, p_user_id, 'ownership_verified', 'signed up with the trusted business email (verified by sign-up code)');
  return 'verified';
end;
$$;
revoke all on function public.verify_by_business_email_login(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_by_business_email_login(uuid, text) to service_role;
