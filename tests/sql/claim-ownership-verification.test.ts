import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261201090000_claim_ownership_verification, offline in PGlite. Never against production.
// Real multi-connection races: tests/pg/claim-concurrency.test.ts (Docker Postgres).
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
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid(), do_not_contact boolean not null default false);
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
  create function cron.unschedule(n text) returns boolean language sql as $$ select true $$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const up = readMigration("migrations/20261201090000_claim_ownership_verification.sql");
const down = readMigration("rollbacks/20261201090000_claim_ownership_verification.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const A = "00000000-0000-0000-0000-0000000000a1"; // alice@photo.com.au
const B = "00000000-0000-0000-0000-0000000000b1"; // bob@dj.com.au
let n = 0;
const hash = () => String(++n).padStart(64, "0");
const q = (v: string | null) => (v === null ? "null" : `'${v.replace(/'/g, "''")}'`);

type Db = Awaited<ReturnType<typeof setupDb>>["db"];

async function prepare(
  db: Db,
  o: { name?: string; ig?: string; email?: string | null; source?: string | null; prospect?: string | null; token?: string; expires?: string } = {}
) {
  const token = o.token ?? hash();
  const data = JSON.stringify({ businessName: o.name ?? `Studio ${n}`, instagram: o.ig ?? "", serviceType: "photographer" });
  const id = (
    await db.query(
      `select public.prepare_assisted_draft(${q(token)}, ${q(data)}::jsonb, ${q(o.email ?? null)}, ${q(o.source ?? null)}, ${q(o.prospect ?? null)}::uuid,
        '${ADMIN}', 'IG DM reply: yes please', now(), ${o.expires ?? "now() + interval '30 days'"}) as id`
    )
  ).rows[0].id as string;
  return { id, token };
}
const reserve = async (db: Db, id: string, user: string, email: string, token: string | null, code = "K7M2PQ") =>
  (await db.query(`select * from public.reserve_listing_draft('${id}', '${user}', ${q(email)}, ${q(token)}, '${code}')`)).rows[0];
const listing = async (db: Db, owner: string, status = "draft") =>
  (await db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${owner}', 'L', '${status}') returning id`)).rows[0].id as string;
const draftRow = async (db: Db, id: string) => (await db.query(`select * from public.vendor_listing_drafts where id='${id}'`)).rows[0];

it("prepare: email optional with its source, permission required, duplicates and do-not-contact refused atomically", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  await prepare(db, { name: "Rosalia Studio", ig: "@rosaliaxstudio" });
  expect(await err(db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by) values ('${hash()}', 'assisted', '${ADMIN}')`))).toMatch(
    /assisted_permission/
  );
  expect(await err(prepare(db, { name: "With Email", email: "x@y.com" }))).toMatch(/assisted_permission/); // email needs a source

  // Same business name (any case/spacing), same Instagram handle, same prospect: refused.
  expect(await err(prepare(db, { name: "  rosalia STUDIO " }))).toMatch(/duplicate key/);
  expect(await err(prepare(db, { name: "Rosalia Florals", ig: "rosaliaxstudio" }))).toMatch(/duplicate key/);
  const p = (await db.query(`insert into public.vendor_prospects default values returning id`)).rows[0].id;
  await prepare(db, { name: "P One", prospect: p });
  expect(await err(prepare(db, { name: "P Two", prospect: p }))).toMatch(/duplicate key/);

  // Already listed: refused.
  await db.exec(`insert into public.service_providers (owner_user_id, name, status) values ('${B}', 'Harbour DJs', 'approved')`);
  expect(await err(prepare(db, { name: "harbour djs" }))).toMatch(/already has an Evntly listing/);

  // Do-not-contact prospect: refused.
  const dnc = (await db.query(`insert into public.vendor_prospects (do_not_contact) values (true) returning id`)).rows[0].id;
  expect(await err(prepare(db, { name: "Opted Out", prospect: dnc }))).toMatch(/do-not-contact/);

  // An expired unclaimed draft makes way for a new one (revoked, not deleted).
  const old = await prepare(db, { name: "Late Bloom", expires: "now() - interval '1 day'" });
  await prepare(db, { name: "Late Bloom" });
  expect((await draftRow(db, old.id)).revoked_at).not.toBeNull();
  const ev = (await db.query(`select action from public.vendor_listing_draft_events where draft_id='${old.id}' order by id`)).rows.map((r) => r.action);
  expect(ev).toEqual(["prepared", "link_issued"]);
});

it("a listing whose claim was rejected doesn't stop a fresh draft for the real owner", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db, { name: "Smr Decors" });
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  await db.exec(`insert into public.service_providers (owner_user_id, name, status) values ('${B}', 'Smr Decors', 'draft')`);
  await db.exec(`update public.vendor_listing_drafts set ownership_rejected_at = now(), ownership_note = 'not the owner' where id='${a.id}'`);
  expect((await prepare(db, { name: "Smr Decors" })).id).toBeTruthy();
});

it("claim: single use, bound to the current link, ownership decided by the database", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);

  // No email → channel code, not verified.
  const a = await prepare(db);
  expect(await reserve(db, a.id, B, "bob@dj.com.au", "f".repeat(64))).toMatchObject({ status: "replaced" });
  expect(await reserve(db, a.id, B, "bob@dj.com.au", null)).toMatchObject({ status: "forbidden" }); // no link and no email on file
  expect(await reserve(db, a.id, B, "bob@dj.com.au", a.token)).toMatchObject({ status: "claimed", ownership_method: "channel_code", ownership_code: "K7M2PQ" });
  expect(await reserve(db, a.id, A, "alice@photo.com.au", a.token)).toMatchObject({ status: "taken" });
  expect(await reserve(db, a.id, B, "bob@dj.com.au", a.token, "ZZZZZZ")).toMatchObject({ status: "resumed", ownership_code: "K7M2PQ" });
  expect((await draftRow(db, a.id)).ownership_verified_at).toBeNull();

  // Email the owner gave us → verified at once; any other email → forbidden.
  const b = await prepare(db, { email: "Alice@Photo.com.au", source: "owner_provided" });
  expect(await reserve(db, b.id, B, "bob@dj.com.au", b.token)).toMatchObject({ status: "forbidden" });
  expect(await reserve(db, b.id, A, "alice@photo.com.au", null)).toMatchObject({ status: "claimed", ownership_method: "email_match" });
  expect((await draftRow(db, b.id)).ownership_verified_at).not.toBeNull();

  // A PUBLISHED email never verifies on its own.
  const C9 = "00000000-0000-0000-0000-0000000000c9";
  await db.exec(`insert into auth.users (id, email) values ('${C9}', 'hello@studio.com')`);
  const c = await prepare(db, { email: "hello@studio.com", source: "published" });
  expect(await reserve(db, c.id, C9, "hello@studio.com", c.token)).toMatchObject({ status: "claimed", ownership_method: "email_review" });
  expect((await draftRow(db, c.id)).ownership_verified_at).toBeNull();

  // Revoked, expired, replaced links can't be claimed.
  const d = await prepare(db);
  await db.exec(`update public.vendor_listing_drafts set revoked_at = now() where id='${d.id}'`);
  expect(await reserve(db, d.id, A, "alice@photo.com.au", d.token)).toMatchObject({ status: "closed" });
  const e = await prepare(db);
  await db.exec(`update public.vendor_listing_drafts set expires_at = now() - interval '1 second' where id='${e.id}'`);
  expect(await reserve(db, e.id, A, "alice@photo.com.au", e.token)).toMatchObject({ status: "closed" });
  const f = await prepare(db);
  await db.exec(`update public.vendor_listing_drafts set token_hash = '${hash()}' where id='${f.id}'`);
  expect(await reserve(db, f.id, A, "alice@photo.com.au", f.token)).toMatchObject({ status: "replaced" });

  // Self drafts: whoever holds the link, whatever email they sign up with.
  const self = (await db.query(`insert into public.vendor_listing_drafts (token_hash, email) values ('${hash()}', 'saved@me.com') returning id, token_hash`)).rows[0];
  expect(await reserve(db, self.id, A, "alice@photo.com.au", self.token_hash)).toMatchObject({ status: "claimed", ownership_method: null });
});

it("the listing is linked in its own transaction; release only before it exists; stale claims are swept", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  const sp = await listing(db, B);
  expect((await draftRow(db, a.id)).provider_id).toBe(sp);
  expect(await reserve(db, a.id, B, "bob@dj.com.au", a.token)).toMatchObject({ status: "saved", provider_id: sp }); // retry after a lost reply
  expect((await db.query(`select public.release_listing_draft('${a.id}', '${B}', 'test') as ok`)).rows[0].ok).toBe(false);

  // Before a listing: only the claimant can release, and it resets everything.
  const b = await prepare(db);
  await reserve(db, b.id, A, "alice@photo.com.au", b.token);
  expect((await db.query(`select public.release_listing_draft('${b.id}', '${B}', 'not mine') as ok`)).rows[0].ok).toBe(false);
  expect((await db.query(`select public.release_listing_draft('${b.id}', '${A}', 'listing not created') as ok`)).rows[0].ok).toBe(true);
  expect(await draftRow(db, b.id)).toMatchObject({ claimed_by: null, claimed_at: null, ownership_method: null, ownership_code: null });

  // Sweeper: only reservations over 2 hours old with no listing.
  const c = await prepare(db);
  await reserve(db, c.id, A, "alice@photo.com.au", c.token);
  await db.exec(`alter table public.vendor_listing_drafts disable trigger trg_vendor_listing_drafts_guard;
                 update public.vendor_listing_drafts set claimed_at = now() - interval '3 hours' where id='${c.id}';
                 alter table public.vendor_listing_drafts enable trigger trg_vendor_listing_drafts_guard;`);
  expect((await db.query(`select public.release_stale_draft_claims() as n`)).rows[0].n).toBe(1);
  expect((await draftRow(db, c.id)).claimed_at).toBeNull();
  expect((await draftRow(db, a.id)).claimed_by).toBe(B); // linked claim untouched
});

it("claimed prepared drafts can't be deleted, rewritten, un-decided or released after listing", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  await listing(db, B);

  expect(await err(db.query(`delete from public.vendor_listing_drafts where id='${a.id}'`))).toMatch(/can't be deleted/);
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by='${A}' where id='${a.id}'`))).toMatch(/can't be rewritten/);
  expect(await err(db.query(`update public.vendor_listing_drafts set ownership_code='ABCDEF' where id='${a.id}'`))).toMatch(/can't be rewritten/);
  expect(await err(db.query(`update public.vendor_listing_drafts set provider_id=null where id='${a.id}'`))).toMatch(/can't be rewritten/);
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_at=null, claimed_by=null where id='${a.id}'`))).toMatch(/can't be released/);
  expect(await err(db.query(`update public.vendor_listing_drafts set origin='self' where id='${a.id}'`))).toMatch(/origin/);
  // Expiry and purge don't touch claimed drafts.
  await db.exec(`update public.vendor_listing_drafts set expires_at = now() - interval '90 days' where id='${a.id}'`);
  await db.exec(`select public.purge_expired_vendor_listing_drafts()`);
  expect(await draftRow(db, a.id)).toBeTruthy();

  await db.exec(`update public.vendor_listing_drafts set ownership_rejected_at = now(), ownership_note = 'look-alike account' where id='${a.id}'`);
  expect(await err(db.query(`update public.vendor_listing_drafts set ownership_rejected_at = null where id='${a.id}'`))).toMatch(/can't be changed or undone/);
  expect(await err(db.query(`update public.vendor_listing_drafts set ownership_verified_at = now() where id='${a.id}'`))).toMatch(/verified_xor_rejected/);
});

it("deleting the listing or the account still works (foreign keys clear the claim fields)", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  const sp = await listing(db, B);
  await db.exec(`delete from public.service_providers where id='${sp}'`);
  expect(await draftRow(db, a.id)).toMatchObject({ provider_id: null, claimed_by: B }); // claim kept: still blocks B's next listing
  expect(await err(db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${B}', 'Again', 'approved')`))).toMatch(/proven they own/);
  // A direct attempt to clear provider_id is still refused while the listing exists.
  const b = await prepare(db);
  await reserve(db, b.id, A, "alice@photo.com.au", b.token);
  await listing(db, A);
  expect(await err(db.query(`update public.vendor_listing_drafts set provider_id=null where id='${b.id}'`))).toMatch(/can't be rewritten/);
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by=null where id='${b.id}'`))).toMatch(/can't be rewritten/);
  // Account deletion (Privacy Act requests) isn't blocked by the guard.
  await db.exec(`delete from public.service_providers where owner_user_id='${A}'; delete from public.users where id='${A}'; delete from auth.users where id='${A}'`);
  expect((await draftRow(db, b.id)).claimed_by).toBeNull();
});

it("approval gate: update, insert and owner change, by listing or claimant; only verification opens it", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  const sp = await listing(db, B);
  expect(await err(db.query(`update public.service_providers set status='approved' where id='${sp}'`))).toMatch(/proven they own/);
  await db.exec(`update public.service_providers set status='pending_review' where id='${sp}'`); // other changes still fine
  expect(await err(db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${B}', 'X', 'approved')`))).toMatch(/proven they own/);
  const live = await listing(db, ADMIN, "approved");
  expect(await err(db.query(`update public.service_providers set owner_user_id='${B}' where id='${live}'`))).toMatch(/proven they own/);

  await db.exec(`update public.vendor_listing_drafts set ownership_verified_at=now(), ownership_verified_by='${ADMIN}', ownership_note='IG DM from @studio' where id='${a.id}'`);
  await db.exec(`update public.service_providers set status='approved' where id='${sp}'`);

  // Email-matched claims never block.
  const b = await prepare(db, { email: "alice@photo.com.au", source: "owner_provided" });
  await reserve(db, b.id, A, "alice@photo.com.au", b.token);
  const spA = await listing(db, A);
  await db.exec(`update public.service_providers set status='approved' where id='${spA}'`);
});

it("previous app version keeps working on the migrated database", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db, { email: "alice@photo.com.au", source: "owner_provided" });
  const sp = await listing(db, A);
  // Old app: create the listing, then mark the draft claimed in one update.
  await db.exec(`update public.vendor_listing_drafts set claimed_by='${A}', claimed_at=now(), provider_id='${sp}' where id='${a.id}'`);
  expect(await draftRow(db, a.id)).toMatchObject({ ownership_method: "email_match" });
  expect((await draftRow(db, a.id)).ownership_verified_at).not.toBeNull();
  // Never for published or missing emails.
  const b = await prepare(db, { email: "hello@x.com", source: "published" });
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by='${B}', claimed_at=now() where id='${b.id}'`))).toMatch(/claim_ownership/);
  const c = await prepare(db);
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by='${B}', claimed_at=now() where id='${c.id}'`))).toMatch(/claim_ownership/);
});

it("drafts, audit log and RPCs are service-role only", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  for (const who of ["anon", A, ADMIN]) {
    expect(await as(who, () => err(db.query(`select * from public.vendor_listing_draft_events`)))).toMatch(/permission denied/);
    expect(await as(who, () => err(db.query(`select * from public.vendor_listing_drafts`)))).toMatch(/permission denied/);
    expect(await as(who, () => err(reserve(db, a.id, A, "alice@photo.com.au", a.token)))).toMatch(/permission denied/);
    expect(await as(who, () => err(db.query(`select public.release_stale_draft_claims()`)))).toMatch(/permission denied/);
  }
  expect(await err(db.query(`insert into public.vendor_listing_draft_events (draft_id, action) values ('${a.id}', 'hacked')`))).toMatch(/check/);
  await db.exec(`delete from public.vendor_listing_drafts where id='${a.id}'`); // unclaimed: allowed (purge)
  expect((await db.query(`select count(*)::int n from public.vendor_listing_draft_events`)).rows[0].n).toBe(2); // history kept
});

it("rollback keeps the gate, guard and history, and stops new email-less drafts", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const open = await prepare(db);
  const claimed = await prepare(db);
  await reserve(db, claimed.id, B, "bob@dj.com.au", claimed.token);
  const sp = await listing(db, B);
  await db.exec(down);

  expect((await draftRow(db, open.id)).revoked_at).not.toBeNull(); // revoked, not deleted
  expect(await err(db.query(`update public.service_providers set status='approved' where id='${sp}'`))).toMatch(/proven they own/);
  expect(await err(db.query(`delete from public.vendor_listing_drafts where id='${claimed.id}'`))).toMatch(/can't be deleted/);
  expect((await db.query(`select count(*)::int n from public.vendor_listing_draft_events`)).rows[0].n).toBeGreaterThan(4);
  // Previous app: email-less refused; with an email works (source filled in).
  expect(
    await err(db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at) values ('${hash()}', 'assisted', '${ADMIN}', 'IG DM reply: yes please', now())`))
  ).toMatch(/need the owner's email/);
  await db.exec(`insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at, email) values ('${hash()}', 'assisted', '${ADMIN}', 'IG DM reply: yes please', now(), 'o@x.com')`);
  // An existing claim can still be verified after rollback, then approved.
  await db.exec(`update public.vendor_listing_drafts set ownership_verified_at=now(), ownership_note='IG DM from @studio' where id='${claimed.id}'`);
  await db.exec(`update public.service_providers set status='approved' where id='${sp}'`);
  expect(await err(db.query(`select public.reserve_listing_draft('${open.id}', '${A}', 'a@b.c', null, 'K7M2PQ')`))).toMatch(/does not exist/);
});
