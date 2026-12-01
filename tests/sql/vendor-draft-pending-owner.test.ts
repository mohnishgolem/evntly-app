import { expect, it } from "vitest";
import { readMigration, setupDb, sha } from "./supabase-stub";

// 20261202090000_vendor_draft_pending_owner, offline in PGlite on top of
// 20261130090000_vendor_listing_drafts. Never runs against production.
const prereqs = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, vendor_id text, user_id uuid, source text,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, source text, campaign text, detail text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text, source text);
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid, created_at timestamptz default now());
  create schema cron;
  create table cron.jobs (name text primary key, schedule text, command text);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.jobs values (n, s, c) returning 1::bigint $$;
  create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.jobs where name = n returning true $$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const up = readMigration("migrations/20261202090000_vendor_draft_pending_owner.sql");
const down = readMigration("rollbacks/20261202090000_vendor_draft_pending_owner.down.sql");

it("links a self draft to the account made on its browser, for that account only", { timeout: 60_000 }, async () => {
  const { db, as, err, ADMIN, A, B } = await setupDb([prereqs, drafts, up]);

  // Browser A: the draft is saved, then A signs up there (pending owner = A).
  await db.exec(`insert into public.vendor_listing_drafts (token_hash, data, campaign) values ('${sha("browser-a")}', '{"businessName":"Harbourlight"}', 'grp1130_swf')`);
  await db.exec(`update public.vendor_listing_drafts set pending_user_id = '${A}', pending_at = now() where token_hash = '${sha("browser-a")}'`);

  // Browser B, no cookie: the lookup the server runs for a signed-in user finds it for A only.
  const lookup = (uid: string) =>
    db.query(
      `select id from public.vendor_listing_drafts
       where pending_user_id = $1 and claimed_at is null and revoked_at is null and expires_at > now() and origin = 'self'`,
      [uid]
    );
  expect((await lookup(A)).rows).toHaveLength(1);
  expect((await lookup(B)).rows).toHaveLength(0);

  // Still service role only: neither the owner nor anyone else reads or writes it directly.
  expect(await as(A, () => err(db.query("select pending_user_id from public.vendor_listing_drafts")))).toMatch(/permission denied/);
  expect(await as(B, () => err(db.exec(`update public.vendor_listing_drafts set pending_user_id = '${B}'`)))).toMatch(/permission denied/);
  expect(await as("anon", () => err(db.query("select * from public.vendor_listing_drafts")))).toMatch(/permission denied/);

  // Assisted drafts can't get a pending owner: only their verified email can claim them.
  await db.exec(`insert into public.vendor_listing_drafts (token_hash, origin, email, created_by, permission_note, permission_at)
    values ('${sha("assisted")}', 'assisted', 'jo@studio.com.au', '${ADMIN}', 'Phone call 24 Nov: yes please', now())`);
  expect(await err(db.exec(`update public.vendor_listing_drafts set pending_user_id = '${A}' where token_hash = '${sha("assisted")}'`))).toMatch(
    /vendor_listing_drafts_pending_self_only/
  );

  // An admin's fresh claim link for a self draft is recorded (who, when).
  await db.exec(`update public.vendor_listing_drafts set claim_link_by = '${ADMIN}', claim_link_at = now() where token_hash = '${sha("browser-a")}'`);
  const row = (await db.query(`select claim_link_by, claim_link_at from public.vendor_listing_drafts where token_hash = '${sha("browser-a")}'`)).rows[0];
  expect(row.claim_link_by).toBe(ADMIN);
  expect(row.claim_link_at).not.toBeNull();

  // Deleting the account forgets the link; the draft itself stays (and expires as before).
  await db.exec(`delete from public.users where id = '${A}'; delete from auth.users where id = '${A}'`);
  expect((await db.query(`select pending_user_id from public.vendor_listing_drafts where token_hash = '${sha("browser-a")}'`)).rows[0].pending_user_id).toBeNull();

  // The existing purge still runs.
  await db.exec("select public.purge_expired_vendor_listing_drafts()");
});

it("rolls back cleanly, and can be re-applied", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up, down]);
  expect(await err(db.query("select pending_user_id from public.vendor_listing_drafts"))).toMatch(/does not exist/);
  expect(await err(db.query("select claim_link_by from public.vendor_listing_drafts"))).toMatch(/does not exist/);
  await db.exec(`insert into public.vendor_listing_drafts (token_hash) values ('${sha("after-down")}')`);
  await db.exec(up);
  await db.exec(up); // idempotent
  expect((await db.query("select count(*)::int n from public.vendor_listing_drafts where pending_user_id is null")).rows[0].n).toBe(1);
});
