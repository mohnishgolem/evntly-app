-- Regression for 20261202090000_vendor_draft_pending_owner, for the local QA
-- database only:
--   docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/vendor_draft_pending_owner_regression.sql
-- Everything runs in one transaction that ends in ROLLBACK: fixtures, the
-- migration and its rollback leave nothing behind.
begin;

-- The table from 20261130090000, if this database doesn't have it yet
-- (section 1 of that migration only; nothing else is needed here).
create table if not exists public.vendor_listing_drafts (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  origin text not null default 'self' check (origin in ('self', 'assisted')),
  data jsonb not null default '{}'::jsonb,
  email text,
  source text,
  campaign text check (campaign is null or char_length(campaign) <= 40),
  visitor_id text,
  created_by uuid references auth.users (id) on delete set null,
  permission_note text,
  permission_at timestamptz,
  link_sent_at timestamptz,
  claim_opened_at timestamptz,
  claimed_by uuid references auth.users (id) on delete set null,
  claimed_at timestamptz,
  provider_id text references public.service_providers (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  constraint vendor_listing_drafts_assisted_permission check (
    origin <> 'assisted'
    or (permission_note is not null and permission_at is not null and email is not null and created_by is not null)
  )
);
alter table public.vendor_listing_drafts enable row level security;
revoke all on public.vendor_listing_drafts from anon, authenticated;

-- ---- 20261202090000_vendor_draft_pending_owner.sql (verbatim) -------------
alter table public.vendor_listing_drafts
  add column if not exists pending_user_id uuid references auth.users (id) on delete set null,
  add column if not exists pending_at timestamptz;

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_pending_self_only;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_pending_self_only
  check (pending_user_id is null or origin = 'self');

create index if not exists vendor_listing_drafts_pending_user_idx
  on public.vendor_listing_drafts (pending_user_id)
  where pending_user_id is not null and claimed_at is null;

alter table public.vendor_listing_drafts
  add column if not exists claim_link_by uuid references auth.users (id) on delete set null,
  add column if not exists claim_link_at timestamptz;

alter table public.vendor_listing_drafts enable row level security;
revoke all on public.vendor_listing_drafts from anon, authenticated;
-- ---------------------------------------------------------------------------

do $$
declare
  res text[] := '{}';
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  d_self uuid;
  n int;
  ok boolean;
begin
  insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data) values
    (v_a, 'vdp-a@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}'),
    (v_b, 'vdp-b@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}'),
    (v_admin, 'vdp-admin@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}');

  -- Browser A saves the draft, then signs up there: pending owner = A.
  insert into public.vendor_listing_drafts (token_hash, data, campaign)
    values (encode(sha256('vdp-browser-a'::bytea), 'hex'), '{"businessName":"Harbourlight"}', 'grp1130_swf')
    returning id into d_self;
  update public.vendor_listing_drafts set pending_user_id = v_a, pending_at = now() where id = d_self;

  -- 1. Browser B (no cookie): found for A, not for B.
  select count(*) into n from public.vendor_listing_drafts
    where pending_user_id = v_a and claimed_at is null and revoked_at is null and expires_at > now() and origin = 'self';
  res := res || (case when n = 1 then 'ok 1 pending draft found for its account' else 'FAIL 1 pending draft not found' end);
  select count(*) into n from public.vendor_listing_drafts where pending_user_id = v_b;
  res := res || (case when n = 0 then 'ok 2 another account finds nothing' else 'FAIL 2 another account sees the draft' end);

  -- 3. Clients can't touch the table (authenticated and anon).
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform 1 from public.vendor_listing_drafts limit 1;
    reset role;
    res := res || 'FAIL 3 authenticated can read drafts'::text;
  exception when insufficient_privilege then
    reset role;
    res := res || 'ok 3 authenticated denied'::text;
  end;
  begin
    set local role anon;
    update public.vendor_listing_drafts set pending_user_id = null;
    reset role;
    res := res || 'FAIL 4 anon can write drafts'::text;
  exception when insufficient_privilege then
    reset role;
    res := res || 'ok 4 anon denied'::text;
  end;

  -- 5. Assisted drafts can't get a pending owner.
  begin
    insert into public.vendor_listing_drafts (token_hash, origin, email, created_by, permission_note, permission_at, pending_user_id)
      values (encode(sha256('vdp-assisted'::bytea), 'hex'), 'assisted', 'jo@example.invalid', v_admin, 'Phone call: yes please', now(), v_a);
    res := res || 'FAIL 5 assisted draft took a pending owner'::text;
  exception when check_violation then
    res := res || 'ok 5 assisted drafts stay email-bound'::text;
  end;

  -- 6. Admin claim link is recorded.
  update public.vendor_listing_drafts set claim_link_by = v_admin, claim_link_at = now(), pending_user_id = null where id = d_self and claimed_at is null;
  select claim_link_by = v_admin and claim_link_at is not null into ok from public.vendor_listing_drafts where id = d_self;
  res := res || (case when ok then 'ok 6 claim link recorded' else 'FAIL 6 claim link not recorded' end);

  -- 7. Deleting an account clears the link (on delete set null).
  update public.vendor_listing_drafts set pending_user_id = v_b where id = d_self;
  delete from public.users where id = v_b::text;
  delete from auth.users where id = v_b;
  select pending_user_id is null into ok from public.vendor_listing_drafts where id = d_self;
  res := res || (case when ok then 'ok 7 account deletion clears pending owner' else 'FAIL 7 pending owner kept after deletion' end);

  -- 8. The partial index exists.
  select count(*) into n from pg_indexes where schemaname = 'public' and indexname = 'vendor_listing_drafts_pending_user_idx';
  res := res || (case when n = 1 then 'ok 8 pending index present' else 'FAIL 8 pending index missing' end);

  raise notice '%', array_to_string(res, E'\n');
  if exists (select 1 from unnest(res) r where r like 'FAIL%') then
    raise exception 'vendor_draft_pending_owner regression failed';
  end if;
end $$;

-- ---- rollbacks/20261202090000_vendor_draft_pending_owner.down.sql (verbatim)
drop index if exists public.vendor_listing_drafts_pending_user_idx;
alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_pending_self_only;
alter table public.vendor_listing_drafts
  drop column if exists claim_link_at,
  drop column if exists claim_link_by,
  drop column if exists pending_at,
  drop column if exists pending_user_id;
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'vendor_listing_drafts'
             and column_name in ('pending_user_id', 'pending_at', 'claim_link_by', 'claim_link_at')) then
    raise exception 'FAIL rollback left columns behind';
  end if;
  raise notice 'ok rollback removed all four columns';
end $$;

rollback;
