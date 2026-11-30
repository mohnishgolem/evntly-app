import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261202090000_claim_funnel_events, offline in PGlite. Never against production.
const prereqs = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, user_id uuid,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, source text, campaign text, detail text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text);
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid);
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid());
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
  create function cron.unschedule(n text) returns boolean language sql as $$ select true $$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const ownership = readMigration("migrations/20261201100000_claim_ownership_verification.sql");
const up = readMigration("migrations/20261202090000_claim_funnel_events.sql");
const down = readMigration("rollbacks/20261202090000_claim_funnel_events.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const A = "00000000-0000-0000-0000-0000000000a1";
let n = 0;
const hash = () => String(++n).padStart(64, "0");
const events = async (db: Awaited<ReturnType<typeof setupDb>>["db"]) =>
  (await db.query("select event, detail, visitor_id from public.funnel_events order by id")).rows;

it("allows the claim-funnel events and keeps the earlier ones", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, ownership, up]);
  for (const e of ["claim_started", "auth_completed", "ownership_verified", "listing_published", "profile_enhanced", "listing_created", "account_created"]) {
    await db.exec(`insert into public.funnel_events (event, visitor_id) values ('${e}', 'visitor-1')`);
  }
  expect(await err(db.exec(`insert into public.funnel_events (event) values ('made_up')`))).toMatch(/funnel_events_event_check/);
});

it("records ownership_verified once, with the draft's visitor id", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, ownership, up]);
  const id = (
    await db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at, visitor_id)
      values ('${hash()}', 'assisted', '${ADMIN}', 'IG DM: yes please', now(), 'visitor-7') returning id`)
  ).rows[0].id;
  await db.exec(`update public.vendor_listing_drafts set claimed_by='${A}', claimed_at=now(), ownership_method='channel_code', ownership_code='K7M2PQ' where id='${id}'`);
  expect(await events(db)).toEqual([]);
  // As verify_ownership_code does it: the claimant, with a note (the guard requires both).
  await db.exec(`update public.vendor_listing_drafts set ownership_verified_at = now(), ownership_verified_by = claimed_by, ownership_note = 'claimant entered the code' where id='${id}'`);
  // Already verified: never counted twice (the hardened claim guard refuses the update outright).
  await db.exec(`update public.vendor_listing_drafts set ownership_verified_at = now() where id='${id}'`).catch(() => {});
  expect(await events(db)).toEqual([{ event: "ownership_verified", detail: "channel_code", visitor_id: "visitor-7" }]);
});

it("records listing_published when a listing first becomes approved (not demo, not twice)", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, ownership, up]);
  const fromDraft = (await db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${A}', 'Harbourlight', 'pending_review') returning id`)).rows[0].id;
  await db.exec(`insert into public.vendor_listing_drafts (token_hash, claimed_by, claimed_at, provider_id, visitor_id) values ('${hash()}', '${A}', now(), '${fromDraft}', 'visitor-9')`);
  const direct = (await db.query(`insert into public.service_providers (name, status) values ('Direct Co', 'pending_review') returning id`)).rows[0].id;
  const demo = (await db.query(`insert into public.service_providers (name, status, is_demo) values ('Sample', 'pending_review', true) returning id`)).rows[0].id;

  await db.exec(`update public.service_providers set status = 'approved' where id in ('${fromDraft}', '${direct}', '${demo}')`);
  await db.exec(`update public.service_providers set status = 'approved' where id = '${fromDraft}'`);
  await db.exec(`update public.service_providers set name = 'Renamed' where id = '${direct}'`);
  const rows = await events(db);
  expect(rows).toHaveLength(2);
  expect(rows).toEqual(
    expect.arrayContaining([
      { event: "listing_published", detail: "self", visitor_id: "visitor-9" },
      { event: "listing_published", detail: "direct", visitor_id: null },
    ])
  );
});

it("never blocks the approval it measures", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, ownership, up]);
  // Simulate a broken funnel table: the approval must still go through.
  await db.exec(`alter table public.funnel_events add constraint no_rows check (false) not valid`);
  const id = (await db.query(`insert into public.service_providers (name, status) values ('Co', 'pending_review') returning id`)).rows[0].id;
  await db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`);
  expect((await db.query(`select status from public.service_providers where id = '${id}'`)).rows[0].status).toBe("approved");
});

it("rolls back cleanly", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, ownership, up]);
  await db.exec(`insert into public.funnel_events (event) values ('auth_completed'), ('listing_created')`);
  await db.exec(down);
  expect((await db.query("select event from public.funnel_events")).rows).toEqual([{ event: "listing_created" }]);
  expect(await err(db.exec(`insert into public.funnel_events (event) values ('claim_started')`))).toMatch(/funnel_events_event_check/);
  const id = (await db.query(`insert into public.service_providers (name, status) values ('Co', 'pending_review') returning id`)).rows[0].id;
  await db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`);
  expect((await db.query("select count(*)::int as n from public.funnel_events")).rows[0].n).toBe(1);
});
