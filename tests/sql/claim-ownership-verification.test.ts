import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261201090000_claim_ownership_verification, offline in PGlite. Never against production.
const prereqs = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, user_id uuid,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text);
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid);
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid());
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const up = readMigration("migrations/20261201090000_claim_ownership_verification.sql");
const down = readMigration("rollbacks/20261201090000_claim_ownership_verification.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const A = "00000000-0000-0000-0000-0000000000a1";
const B = "00000000-0000-0000-0000-0000000000b1";
let n = 0;
const hash = () => String(++n).padStart(64, "0");

const assisted = (extra = "") =>
  `insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at${extra ? ", " + extra.split("=")[0] : ""})
   values ('${hash()}', 'assisted', '${ADMIN}', 'IG DM reply: yes please', now()${extra ? ", " + extra.split("=")[1] : ""}) returning id`;

// The claim the app makes: conditional, so it can only succeed once.
const claimSql = (id: string, user: string, method = "channel_code", code = "'K7M2PQ'", verified = "null") => `
  update public.vendor_listing_drafts
  set claimed_by = '${user}', claimed_at = now(), ownership_method = '${method}', ownership_code = ${code}, ownership_verified_at = ${verified}
  where id = '${id}' and claimed_at is null and revoked_at is null and expires_at > now()
  returning id`;

it("prepared drafts no longer need an email, but still need recorded permission", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  expect((await db.query(assisted())).rows).toHaveLength(1);
  expect(
    await err(db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by) values ('${hash()}', 'assisted', '${ADMIN}')`))
  ).toMatch(/assisted_permission/);
  const p = (await db.query(`insert into public.vendor_prospects default values returning id`)).rows[0].id;
  expect((await db.query(assisted(`prospect_id='${p}'`))).rows).toHaveLength(1);
});

it("a claim is single-use and must say how ownership is proven", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const id = (await db.query(assisted())).rows[0].id;

  // No ownership method / channel code without a code / email match without verification: refused.
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by='${A}', claimed_at=now() where id='${id}'`))).toMatch(/claim_ownership/);
  expect(await err(db.query(claimSql(id, A, "channel_code", "null")))).toMatch(/claim_ownership/);
  expect(await err(db.query(claimSql(id, A, "email_match", "null", "null")))).toMatch(/claim_ownership/);
  expect(await err(db.query(claimSql(id, A, "channel_code", "'BAD0O1'")))).toMatch(/check/);

  // First claim wins; a second account racing the same link gets nothing.
  expect((await db.query(claimSql(id, A))).rows).toHaveLength(1);
  expect((await db.query(claimSql(id, B))).rows).toHaveLength(0);
  expect((await db.query(`select claimed_by from public.vendor_listing_drafts where id='${id}'`)).rows[0].claimed_by).toBe(A);

  // Revoked or expired links can't be claimed.
  const revoked = (await db.query(assisted(`revoked_at=now()`))).rows[0].id;
  expect((await db.query(claimSql(revoked, B))).rows).toHaveLength(0);
  const expired = (await db.query(assisted(`expires_at=now() - interval '1 minute'`))).rows[0].id;
  expect((await db.query(claimSql(expired, B))).rows).toHaveLength(0);

  // Verified and rejected can't both be set.
  expect(
    await err(db.query(`update public.vendor_listing_drafts set ownership_verified_at=now(), ownership_rejected_at=now() where id='${id}'`))
  ).toMatch(/verified_xor_rejected/);
});

it("a listing claimed from a prepared draft can't be approved until ownership is verified", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const listing = async (owner: string) =>
    (await db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${owner}', 'Studio', 'draft') returning id`)).rows[0].id;

  // Linked by provider_id.
  const spA = await listing(A);
  const d1 = (await db.query(assisted())).rows[0].id;
  await db.query(claimSql(d1, A));
  await db.exec(`update public.vendor_listing_drafts set provider_id='${spA}' where id='${d1}'`);
  expect(await err(db.query(`update public.service_providers set status='approved' where id='${spA}'`))).toMatch(/proven they own/);
  await db.exec(`update public.service_providers set status='pending_review' where id='${spA}'`); // other changes still fine

  // Rejected stays blocked.
  await db.exec(`update public.vendor_listing_drafts set ownership_rejected_at=now(), ownership_note='look-alike account' where id='${d1}'`);
  expect(await err(db.query(`update public.service_providers set status='approved' where id='${spA}'`))).toMatch(/proven they own/);

  // Never linked to the listing (provider_id null): still blocked, by claimant.
  const spB = await listing(B);
  const d2 = (await db.query(assisted())).rows[0].id;
  await db.query(claimSql(d2, B));
  expect(await err(db.query(`update public.service_providers set status='approved' where id='${spB}'`))).toMatch(/proven they own/);

  // Verified: approval goes through.
  await db.exec(`update public.vendor_listing_drafts set ownership_verified_at=now(), ownership_verified_by='${ADMIN}', ownership_note='IG DM from @studio' where id='${d2}'`);
  await db.exec(`update public.service_providers set status='approved' where id='${spB}'`);
  expect((await db.query(`select status from public.service_providers where id='${spB}'`)).rows[0].status).toBe("approved");

  // Email match is verified at claim time; self drafts never block.
  const C2 = "00000000-0000-0000-0000-0000000000c2";
  await db.exec(`insert into auth.users values ('${C2}', 'c2@x.com', now())`);
  const spC = await listing(C2);
  const d3 = (await db.query(assisted(`email='c2@x.com'`))).rows[0].id;
  await db.query(claimSql(d3, C2, "email_match", "null", "now()"));
  await db.exec(`update public.service_providers set status='approved' where id='${spC}'`);
  const self = (await db.query(`insert into public.vendor_listing_drafts (token_hash) values ('${hash()}') returning id`)).rows[0].id;
  await db.exec(`update public.vendor_listing_drafts set claimed_by='${A}', claimed_at=now(), provider_id='${spA}' where id='${self}'`);
});

it("stays compatible with the previous app version and closes insert / owner-change paths", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  // Old app claims an email-bound draft without ownership_method: filled in as an email match.
  const d = (await db.query(assisted(`email='jess@studio.com.au'`))).rows[0].id;
  await db.exec(`update public.vendor_listing_drafts set claimed_by='${A}', claimed_at=now() where id='${d}'`);
  const row = (await db.query(`select ownership_method, ownership_verified_at from public.vendor_listing_drafts where id='${d}'`)).rows[0];
  expect(row.ownership_method).toBe("email_match");
  expect(row.ownership_verified_at).not.toBeNull();

  // Email-less drafts are never auto-verified this way.
  const e = (await db.query(assisted())).rows[0].id;
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by='${B}', claimed_at=now() where id='${e}'`))).toMatch(/claim_ownership/);

  // Unverified claimant: can't insert an approved listing, can't be handed an approved one.
  await db.query(claimSql(e, B));
  expect(await err(db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${B}', 'X', 'approved')`))).toMatch(/proven they own/);
  const live = (await db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${ADMIN}', 'Y', 'approved') returning id`)).rows[0].id;
  expect(await err(db.query(`update public.service_providers set owner_user_id='${B}' where id='${live}'`))).toMatch(/proven they own/);
});

it("the audit log is service-role only", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, up]);
  const id = (await db.query(assisted())).rows[0].id;
  await db.exec(`insert into public.vendor_listing_draft_events (draft_id, action) values ('${id}', 'prepared')`);
  expect(await err(db.query(`insert into public.vendor_listing_draft_events (draft_id, action) values ('${id}', 'hacked')`))).toMatch(/check/);
  for (const who of ["anon", A, ADMIN]) {
    expect(await as(who, () => err(db.query(`select * from public.vendor_listing_draft_events`)))).toMatch(/permission denied/);
    expect(await as(who, () => err(db.query(`select * from public.vendor_listing_drafts`)))).toMatch(/permission denied/);
  }
  // History survives the draft being purged.
  await db.exec(`delete from public.vendor_listing_drafts where id='${id}'`);
  expect((await db.query(`select count(*)::int n from public.vendor_listing_draft_events`)).rows[0].n).toBe(1);
});

it("rolls back cleanly", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  await db.query(assisted()); // unclaimed, no email: removed by the rollback
  const claimed = (await db.query(assisted())).rows[0].id;
  await db.query(claimSql(claimed, A));
  await db.exec(down);
  expect(await err(db.query(`select * from public.vendor_listing_draft_events`))).toMatch(/does not exist/);
  expect((await db.query(`select count(*)::int n from public.vendor_listing_drafts`)).rows[0].n).toBe(1);
  expect(
    await err(db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at) values ('${hash()}', 'assisted', '${ADMIN}', 'IG DM reply: yes please', now())`))
  ).toMatch(/assisted_permission/);
});
