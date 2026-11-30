-- Vendor discovery: research previews prepared by the discovery engine
-- (src/lib/acquisition/discovery), kept SEPARATE from claimable drafts.
--
-- NOT APPLIED. Needs Sai's approval before it touches any shared database.
--
-- Why separate: a research preview is our own notes about a public business
-- (what their website says, with a source for every field). It is not a
-- listing and not something the owner has agreed to. It becomes a claimable
-- vendor_listing_drafts row (20261130090000 / 20261201090000) only when the
-- owner's permission is documented, through the existing assisted-draft path
-- (adminCreateAssistedDraft), never directly.
--
-- 1. vendor_discovery_runs: one row per run (config, limits, counts, cost,
--    dry_run). A run can't record spend above its own cap.
-- 2. vendor_research_previews: ListingDraft-shaped data + per-field evidence
--    {field, value, source_url, fetched_at, method}, confidence, missing and
--    needs-confirmation fields, Sydney service-area and activity verdicts,
--    category, duplicate matches, consent status, review status.
--      * duplicate protection in the database: normalised business name,
--        website domain, Instagram handle and ABN are each UNIQUE among
--        live previews (rejected / duplicate rows don't block a re-find);
--      * a preview can only be 'promoted' with recorded permission evidence
--        and the draft it became; never when do-not-contact;
--      * at most 100 previews created per Sydney calendar day (hard cap; the
--        app's daily limit is lower and configurable).
-- 1b. vendor_recovery_queue: the recovery pack (interested prospects,
--    accounts without listings, incomplete listings), imported only after
--    a dry run and Sai's go-ahead.
-- 3. vendor_discovery_events: audit log of every run, preview change,
--    permission record, promotion and rejection.
-- 4. discovery_find_duplicates(): one database-side check of a candidate
--    against prospects, previews, listings, drafts, the waitlist and
--    accounts, on name, domain, Instagram, ABN, email and person name.
--
-- Access: service role only (RLS on, no policies, no grants), like
-- vendor_listing_drafts. The admin workspace reads and writes through
-- server actions that require an admin session with MFA first.
--
-- Rollback: supabase/rollbacks/20261204090000_vendor_discovery.down.sql

-- Normalisers (immutable, so they can back generated columns and indexes).
-- Keep in step with src/lib/acquisition/discovery/normalize.ts.
create or replace function public.discovery_norm_name(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select nullif(btrim(regexp_replace(regexp_replace(regexp_replace(
    lower(coalesce(p, '')),
    '&', ' and ', 'g'),
    '\m(pty|ltd|limited|co|the)\M', ' ', 'g'),
    '[^a-z0-9]+', ' ', 'g')), '');
$$;

create or replace function public.discovery_norm_domain(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select nullif(regexp_replace(regexp_replace(regexp_replace(
    lower(btrim(coalesce(p, ''))),
    '^[a-z]+://', ''),
    '^www\.', ''),
    '[:/?#].*$', ''), '');
$$;

-- Instagram handles use public.normalize_instagram() from
-- 20261201090000_claim_ownership_verification (one normaliser for claims
-- and discovery).

-- 1 ---------------------------------------------------------------------------
create table if not exists public.vendor_discovery_runs (
  id uuid primary key default gen_random_uuid(),
  started_by uuid references auth.users (id) on delete set null,
  dry_run boolean not null default true,
  sources text[] not null default '{}' check (sources <@ array['existing_prospects', 'website', 'search_api', 'abn_lookup', 'csv_import', 'osm', 'directory', 'recovery_queue']::text[]),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and pg_column_size(config) <= 16384),
  business_limit integer not null check (business_limit between 1 and 100),
  spend_cap_cents integer not null default 0 check (spend_cap_cents between 0 and 5000),
  cost_cents numeric(10, 4) not null default 0 check (cost_cents >= 0),
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  status text not null default 'running' check (status in ('running', 'finished', 'stopped_limit', 'stopped_spend', 'failed')),
  error text check (error is null or char_length(error) <= 500),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint vendor_discovery_runs_within_cap check (cost_cents <= spend_cap_cents)
);
create index if not exists vendor_discovery_runs_started_idx on public.vendor_discovery_runs (started_at desc);

-- 1b --------------------------------------------------------------------------
-- The recovery queue: one deduplicated list of people who already showed
-- interest (interested prospects, verified accounts without a listing,
-- approved-but-incomplete listings), seeded from Sai's recovery pack CSV
-- (outreach/12-recovery-pack-1-dec.csv) by an import with a dry-run mode.
-- permission_class: A1 = explicit yes to us setting it up (claim-link
-- eligible once confirmed); A2 = yes to a listing or link, not to a
-- prepared draft; B = interested only; C = unclear; '-' = not applicable.
create table if not exists public.vendor_recovery_queue (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text not null unique check (dedupe_key ~ '^(prospect|account|listing|name):.{1,200}$'),
  kind text not null check (kind in ('interested_prospect', 'account_no_listing', 'incomplete_listing')),
  permission_class text not null check (permission_class in ('A1', 'A2', 'B', 'C', '-')),
  priority integer not null check (priority between 0 and 10000),
  prospect_id uuid references public.vendor_prospects (id) on delete set null,
  business_name text not null check (char_length(btrim(business_name)) between 1 and 200),
  category text check (category is null or category ~ '^[a-z_]{2,40}$'),
  suburb text check (suburb is null or char_length(suburb) <= 120),
  event_types text[] not null default '{}',
  links text check (links is null or char_length(links) <= 300),
  section text check (section is null or char_length(section) <= 120),
  permission_evidence text check (permission_evidence is null or char_length(permission_evidence) <= 1000),
  flag text check (flag is null or char_length(flag) <= 1000),
  next_action text check (next_action is null or char_length(next_action) <= 500),
  earliest_send text check (earliest_send is null or char_length(earliest_send) <= 60),
  channel text check (channel is null or char_length(channel) <= 200),
  path text check (path is null or char_length(path) <= 300),
  owner_email text check (owner_email is null or (char_length(owner_email) <= 254 and owner_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  owner_email_source text check (owner_email_source is null or owner_email_source in ('owner_provided', 'published')),
  owner_words text check (owner_words is null or char_length(owner_words) <= 1000),
  -- Sai's drafted messages, with [CLAIM LINK] where the link goes.
  messages text[] not null default '{}' check (cardinality(messages) <= 4),
  sai_minutes integer check (sai_minutes is null or sai_minutes between 0 and 600),
  status text not null default 'open' check (status in ('open', 'preview_ready', 'link_ready', 'sent', 'done', 'held')),
  source_file text check (source_file is null or char_length(source_file) <= 200),
  -- Pilot tracking, typed by Sai (nothing here sends anything):
  pilot text check (pilot is null or pilot ~ '^[a-z0-9-]{1,40}$'),
  message_sent_at timestamptz,
  -- The ONE follow-up, at least 7 days after the message (enforced below).
  follow_up_sent_at timestamptz,
  -- Where they stopped, and their answer to "what stopped you?" in the thread.
  stop_stage text check (stop_stage is null or stop_stage in (
    'no_reply', 'declined', 'not_opened', 'opened_not_claimed', 'claimed_not_verified',
    'verified_not_complete', 'complete_not_submitted', 'submitted_not_approved', 'live'
  )),
  stop_reason text check (stop_reason is null or char_length(stop_reason) <= 500),
  stop_asked_at timestamptz,
  sai_minutes_spent integer check (sai_minutes_spent is null or sai_minutes_spent between 0 and 600),
  imported_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.vendor_recovery_queue drop constraint if exists vendor_recovery_queue_one_follow_up;
alter table public.vendor_recovery_queue add constraint vendor_recovery_queue_one_follow_up check (
  follow_up_sent_at is null or (message_sent_at is not null and follow_up_sent_at >= message_sent_at + interval '7 days')
);
create index if not exists vendor_recovery_queue_pilot_idx on public.vendor_recovery_queue (pilot) where pilot is not null;
create index if not exists vendor_recovery_queue_open_idx on public.vendor_recovery_queue (priority) where status not in ('done', 'held');

-- A do-not-contact prospect is held, whatever the import said.
create or replace function public.vendor_recovery_queue_dnc()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.prospect_id is not null and exists (
    select 1 from public.vendor_prospects p where p.id = new.prospect_id and p.do_not_contact
  ) then
    new.status := 'held';
    new.flag := left('Do not contact. ' || coalesce(new.flag, ''), 1000);
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.vendor_recovery_queue_dnc() from public, anon, authenticated;
drop trigger if exists trg_vendor_recovery_queue_dnc on public.vendor_recovery_queue;
create trigger trg_vendor_recovery_queue_dnc
  before insert or update on public.vendor_recovery_queue
  for each row execute function public.vendor_recovery_queue_dnc();

alter table public.vendor_recovery_queue enable row level security;
revoke all on public.vendor_recovery_queue from public, anon, authenticated;

-- 2 ---------------------------------------------------------------------------
create table if not exists public.vendor_research_previews (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.vendor_discovery_runs (id) on delete set null,
  prospect_id uuid references public.vendor_prospects (id) on delete set null,
  source text not null check (source in ('existing_prospects', 'website', 'search_api', 'abn_lookup', 'csv_import', 'osm', 'directory', 'recovery_queue')),
  queue_id uuid references public.vendor_recovery_queue (id) on delete set null,
  business_name text not null check (char_length(btrim(business_name)) between 2 and 160),
  trading_name text check (trading_name is null or char_length(trading_name) <= 160),
  person_name text check (person_name is null or char_length(person_name) <= 120),
  website text check (website is null or char_length(website) <= 300),
  instagram text check (instagram is null or char_length(instagram) <= 120),
  abn text check (abn is null or abn ~ '^[0-9]{11}$'),
  category text check (category is null or category ~ '^[a-z_]{2,40}$'),
  name_normalized text generated always as (public.discovery_norm_name(business_name)) stored,
  website_domain text generated always as (public.discovery_norm_domain(website)) stored,
  instagram_handle text generated always as (public.normalize_instagram(instagram)) stored,
  -- ListingDraft shape (src/lib/vendor-journey/draft.ts). Never prices,
  -- packages, reviews or credentials the business didn't publish.
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 32768),
  -- [{field, value, source_url, fetched_at, method}], one per filled field.
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array' and pg_column_size(evidence) <= 65536),
  confidence numeric(4, 3) not null default 0 check (confidence between 0 and 1),
  missing_fields text[] not null default '{}',
  needs_confirmation text[] not null default '{}',
  service_area text not null default 'unknown' check (service_area in ('sydney', 'outside', 'unknown')),
  service_area_note text check (service_area_note is null or char_length(service_area_note) <= 300),
  activity text not null default 'unknown' check (activity in ('active', 'stale', 'unknown')),
  activity_seen_at date,
  duplicate_matches jsonb not null default '[]'::jsonb check (jsonb_typeof(duplicate_matches) = 'array'),
  -- Permission to PREPARE a claimable draft for them. A published email or
  -- public profile is never permission.
  consent_status text not null default 'none' check (consent_status in ('none', 'documented', 'do_not_contact')),
  permission_evidence text check (permission_evidence is null or char_length(permission_evidence) between 10 and 1000),
  permission_at date,
  -- Evidence the engine FOUND (e.g. a quoted "yes" in the recovery pack).
  -- Never permission by itself: an admin confirms it, which copies it into
  -- permission_evidence and sets consent_status = 'documented'.
  proposed_permission text check (proposed_permission is null or char_length(proposed_permission) between 10 and 1000),
  proposed_permission_source text check (proposed_permission_source is null or char_length(proposed_permission_source) <= 200),
  -- The address the claim is locked to, and where it came from (#109's
  -- prepare_assisted_draft: a published one needs an admin check).
  owner_email text check (owner_email is null or (char_length(owner_email) <= 254 and owner_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  owner_email_source text check (owner_email_source is null or owner_email_source in ('owner_provided', 'published')),
  -- An email published on their OFFICIAL website (domain = the site's) and the
  -- page it's on. Copied to the draft's business_email /
  -- business_email_evidence_url (20261205) for verification only; never used
  -- to contact anyone.
  business_email text check (business_email is null or (char_length(business_email) <= 254 and business_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  business_email_evidence_url text check (business_email_evidence_url is null or (char_length(business_email_evidence_url) <= 500 and business_email_evidence_url ~* '^https?://')),
  status text not null default 'needs_review'
    check (status in ('needs_review', 'approved', 'rejected', 'duplicate', 'promoted')),
  review_note text check (review_note is null or char_length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  promoted_draft_id uuid references public.vendor_listing_drafts (id) on delete set null,
  promoted_at timestamptz,
  preview_viewed_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vendor_research_previews_business_email_evidence check ((business_email is null) = (business_email_evidence_url is null)),
  constraint vendor_research_previews_permission_documented check (
    consent_status <> 'documented' or (permission_evidence is not null and permission_at is not null)
  ),
  constraint vendor_research_previews_promotion_gate check (
    status <> 'promoted' or (consent_status = 'documented' and promoted_at is not null)
  )
);

-- Identities: one live preview per business name, domain, handle and ABN.
-- Rejected and duplicate rows step aside so a business can be found again.
create unique index if not exists vendor_research_previews_name_uq on public.vendor_research_previews (name_normalized)
  where status not in ('rejected', 'duplicate');
create unique index if not exists vendor_research_previews_domain_uq on public.vendor_research_previews (website_domain)
  where website_domain is not null and status not in ('rejected', 'duplicate');
create unique index if not exists vendor_research_previews_instagram_uq on public.vendor_research_previews (instagram_handle)
  where instagram_handle is not null and status not in ('rejected', 'duplicate');
create unique index if not exists vendor_research_previews_abn_uq on public.vendor_research_previews (abn)
  where abn is not null and status not in ('rejected', 'duplicate');
-- And one preview per prospect.
create unique index if not exists vendor_research_previews_prospect_uq on public.vendor_research_previews (prospect_id)
  where prospect_id is not null and status not in ('rejected', 'duplicate');
create index if not exists vendor_research_previews_status_idx on public.vendor_research_previews (status, created_at desc);
create index if not exists vendor_research_previews_run_idx on public.vendor_research_previews (run_id);

-- Matching existing prospects and listings by the same identities.
create index if not exists vendor_prospects_name_norm_idx on public.vendor_prospects (public.discovery_norm_name(business_name));
create index if not exists vendor_prospects_domain_norm_idx on public.vendor_prospects (public.discovery_norm_domain(website));
create index if not exists vendor_prospects_instagram_norm_idx on public.vendor_prospects (public.normalize_instagram(instagram));

-- Promoted previews keep their link to the draft; changing a promoted
-- preview (other than its view tracking) is refused.
create or replace function public.vendor_research_previews_guard()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  today_count integer;
begin
  if tg_op = 'INSERT' then
    select count(*) into today_count from public.vendor_research_previews
    where (created_at at time zone 'Australia/Sydney')::date = (now() at time zone 'Australia/Sydney')::date;
    if today_count >= 100 then
      raise exception 'Daily discovery limit reached (100 previews a day).' using errcode = 'P0001';
    end if;
    if new.status = 'promoted' then
      raise exception 'A preview is promoted only after review, with documented permission.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if old.status = 'promoted' and (
       new.status is distinct from old.status or new.data is distinct from old.data
       or new.promoted_draft_id is distinct from old.promoted_draft_id and new.promoted_draft_id is not null
     ) then
    raise exception 'This preview has been promoted to a claimable draft; edit the draft instead.' using errcode = 'P0001';
  end if;
  if new.status = 'promoted' and old.status not in ('approved', 'promoted') then
    raise exception 'Approve the preview before promoting it.' using errcode = 'P0001';
  end if;
  if new.consent_status = 'do_not_contact' and new.status = 'promoted' then
    raise exception 'Do-not-contact businesses can''t be promoted.' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.vendor_research_previews_guard() from public, anon, authenticated;
drop trigger if exists trg_vendor_research_previews_guard on public.vendor_research_previews;
create trigger trg_vendor_research_previews_guard
  before insert or update on public.vendor_research_previews
  for each row execute function public.vendor_research_previews_guard();

-- A preview linked to a do-not-contact prospect is do-not-contact too,
-- whatever the engine said.
create or replace function public.vendor_research_previews_dnc()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.prospect_id is not null and exists (
    select 1 from public.vendor_prospects p where p.id = new.prospect_id and p.do_not_contact
  ) then
    new.consent_status := 'do_not_contact';
    new.permission_evidence := null;
    new.permission_at := null;
    new.proposed_permission := null;
  end if;
  return new;
end;
$$;
revoke all on function public.vendor_research_previews_dnc() from public, anon, authenticated;
drop trigger if exists trg_vendor_research_previews_dnc on public.vendor_research_previews;
create trigger trg_vendor_research_previews_dnc
  before insert or update of prospect_id, consent_status on public.vendor_research_previews
  for each row execute function public.vendor_research_previews_dnc();

-- 3 ---------------------------------------------------------------------------
create table if not exists public.vendor_discovery_events (
  id bigserial primary key,
  run_id uuid references public.vendor_discovery_runs (id) on delete set null,
  preview_id uuid references public.vendor_research_previews (id) on delete set null,
  queue_id uuid references public.vendor_recovery_queue (id) on delete set null,
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in (
    'run_started', 'run_finished', 'run_stopped', 'preview_created', 'preview_refreshed', 'preview_edited',
    'approved', 'rejected', 'marked_duplicate', 'permission_recorded', 'promoted', 'invitation_copied', 'preview_viewed',
    'queue_imported', 'queue_updated', 'bulk_promoted'
  )),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists vendor_discovery_events_preview_idx on public.vendor_discovery_events (preview_id, created_at desc);
create index if not exists vendor_discovery_events_run_idx on public.vendor_discovery_events (run_id, created_at desc);

alter table public.vendor_discovery_runs enable row level security;
alter table public.vendor_research_previews enable row level security;
alter table public.vendor_discovery_events enable row level security;
revoke all on public.vendor_discovery_runs, public.vendor_research_previews, public.vendor_discovery_events from public, anon, authenticated;
revoke all on sequence public.vendor_discovery_events_id_seq from public, anon, authenticated;

-- 4 ---------------------------------------------------------------------------
-- Every existing record a candidate might be. 'identity' = same domain,
-- Instagram, ABN or email (almost certainly the same business); 'name' =
-- same normalised business/trading name; 'person' = an account or listing
-- contact with the same person name (a human checks).
create or replace function public.discovery_find_duplicates(
  p_name text, p_domain text default null, p_instagram text default null, p_abn text default null,
  p_email text default null, p_person text default null, p_exclude_preview uuid default null
)
returns table (kind text, record_id text, label text, matched_on text, strength text)
language sql
stable
security definer
set search_path to ''
as $$
  with c as (
    select public.discovery_norm_name(p_name) as nm,
           public.discovery_norm_domain(p_domain) as dom,
           public.normalize_instagram(p_instagram) as ig,
           nullif(regexp_replace(coalesce(p_abn, ''), '\D', '', 'g'), '') as abn,
           nullif(lower(btrim(coalesce(p_email, ''))), '') as em,
           nullif(lower(btrim(coalesce(p_person, ''))), '') as person
  )
  -- prospects
  select 'prospect', p.id::text, p.business_name, m.on_, m.strength
  from public.vendor_prospects p, c,
  lateral (values
    ('website_domain', 'identity', c.dom is not null and public.discovery_norm_domain(p.website) = c.dom),
    ('instagram', 'identity', c.ig is not null and public.normalize_instagram(p.instagram) = c.ig),
    ('email', 'identity', c.em is not null and p.email_normalized = c.em),
    ('business_name', 'name', c.nm is not null and public.discovery_norm_name(p.business_name) = c.nm)
  ) as m(on_, strength, hit)
  where m.hit
  union all
  -- other research previews
  select 'preview', r.id::text, r.business_name, m.on_, m.strength
  from public.vendor_research_previews r, c,
  lateral (values
    ('website_domain', 'identity', c.dom is not null and r.website_domain = c.dom),
    ('instagram', 'identity', c.ig is not null and r.instagram_handle = c.ig),
    ('abn', 'identity', c.abn is not null and r.abn = c.abn),
    ('business_name', 'name', c.nm is not null and (r.name_normalized = c.nm or public.discovery_norm_name(r.trading_name) = c.nm)),
    ('person_name', 'person', c.person is not null and lower(btrim(r.person_name)) = c.person)
  ) as m(on_, strength, hit)
  where m.hit and r.status not in ('rejected', 'duplicate') and r.id is distinct from p_exclude_preview
  union all
  -- listings (demo samples excluded)
  select 'listing', sp.id, sp.name, m.on_, m.strength
  from public.service_providers sp, c,
  lateral (values
    ('abn', 'identity', c.abn is not null and sp.abn = c.abn),
    ('website_or_instagram', 'identity', (c.dom is not null and public.discovery_norm_domain(sp.social_link) = c.dom)
                                       or (c.ig is not null and public.normalize_instagram(sp.social_link) = c.ig)),
    ('email', 'identity', c.em is not null and lower(sp.owner_email) = c.em),
    ('email_domain', 'identity', c.dom is not null and split_part(lower(sp.owner_email), '@', 2) = c.dom),
    ('business_name', 'name', c.nm is not null and public.discovery_norm_name(sp.name) = c.nm),
    ('person_name', 'person', c.person is not null and lower(btrim(sp.contact_name)) = c.person)
  ) as m(on_, strength, hit)
  where m.hit and not coalesce(sp.is_demo, false)
  union all
  -- open or claimed drafts
  select 'draft', d.id::text, d.data ->> 'businessName', m.on_, m.strength
  from public.vendor_listing_drafts d, c,
  lateral (values
    ('website_domain', 'identity', c.dom is not null and public.discovery_norm_domain(d.data ->> 'website') = c.dom),
    ('instagram', 'identity', c.ig is not null and public.normalize_instagram(d.data ->> 'instagram') = c.ig),
    ('email', 'identity', c.em is not null and lower(d.email) = c.em),
    ('business_name', 'name', c.nm is not null and public.discovery_norm_name(d.data ->> 'businessName') = c.nm)
  ) as m(on_, strength, hit)
  where m.hit and d.revoked_at is null
  union all
  -- waitlist
  select 'waitlist', w.id::text, coalesce(w.business_name, w.first_name), m.on_, m.strength
  from public.vendor_waitlist w, c,
  lateral (values
    ('email', 'identity', c.em is not null and w.email_normalized = c.em),
    ('instagram', 'identity', c.ig is not null and public.normalize_instagram(w.instagram) = c.ig),
    ('business_name', 'name', c.nm is not null and public.discovery_norm_name(w.business_name) = c.nm)
  ) as m(on_, strength, hit)
  where m.hit
  union all
  -- accounts, by email or the name they signed up with
  select 'account', u.id::text, coalesce(au.raw_user_meta_data ->> 'full_name', u.email), m.on_, m.strength
  from public.users u join auth.users au on au.id::text = u.id::text, c,
  lateral (values
    ('email', 'identity', c.em is not null and lower(u.email) = c.em),
    -- bookings@studio.com.au for studio.com.au: the same business under another name.
    ('email_domain', 'identity', c.dom is not null and split_part(lower(u.email), '@', 2) = c.dom),
    ('person_name', 'person', c.person is not null
       and lower(btrim(coalesce(au.raw_user_meta_data ->> 'full_name', au.raw_user_meta_data ->> 'name', ''))) = c.person),
    ('business_name', 'name', c.nm is not null
       and public.discovery_norm_name(coalesce(au.raw_user_meta_data ->> 'full_name', au.raw_user_meta_data ->> 'name')) = c.nm)
  ) as m(on_, strength, hit)
  where m.hit;
$$;
revoke all on function public.discovery_find_duplicates(text, text, text, text, text, text, uuid) from public, anon, authenticated;
