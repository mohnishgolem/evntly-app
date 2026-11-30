import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261201090000_claim_ownership_verification, offline in PGlite. Never against production.
// Real multi-connection races: tests/pg/claim-concurrency.test.ts (Docker Postgres).
const prereqs = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  alter table public.service_providers add column social_link text;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, user_id uuid,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text);
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid);
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid(), instagram text, do_not_contact boolean not null default false);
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
  o: { name?: string; ig?: string; email?: string | null; source?: string | null; prospect?: string | null; expires?: string } = {}
) {
  const token = hash();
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
const code = async (db: Db, user: string, c: string) => (await db.query(`select public.verify_ownership_code('${user}', '${c}') as r`)).rows[0].r;
const ageClaim = (db: Db, id: string, interval: string) =>
  db.exec(`alter table public.vendor_listing_drafts disable trigger trg_vendor_listing_drafts_guard;
           update public.vendor_listing_drafts set claimed_at = now() - interval '${interval}' where id='${id}';
           alter table public.vendor_listing_drafts enable trigger trg_vendor_listing_drafts_guard;`);

it("prepare: email optional with its source, permission required, duplicates and do-not-contact refused atomically", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  await prepare(db, { name: "Rosalia Studio", ig: "@rosaliaxstudio" });
  expect(await err(db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by) values ('${hash()}', 'assisted', '${ADMIN}')`))).toMatch(
    /assisted_permission/
  );

  // Same business name (any case/spacing), same Instagram in any form, same prospect: refused.
  expect(await err(prepare(db, { name: "  rosalia STUDIO " }))).toMatch(/duplicate key/);
  for (const ig of ["rosaliaxstudio", "https://www.instagram.com/RosaliaXStudio/?hl=en", "instagram.com/rosaliaxstudio"]) {
    expect(await err(prepare(db, { name: `Rosalia ${ig.length}`, ig }))).toMatch(/duplicate key/);
  }
  const p = (await db.query(`insert into public.vendor_prospects default values returning id`)).rows[0].id;
  await prepare(db, { name: "P One", prospect: p });
  expect(await err(prepare(db, { name: "P Two", prospect: p }))).toMatch(/duplicate key/);

  // Already listed, by name or by the listing's Instagram link: refused.
  await db.exec(`insert into public.service_providers (owner_user_id, name, status, social_link) values ('${B}', 'Harbour DJs', 'approved', 'https://www.instagram.com/harbourdjs/')`);
  expect(await err(prepare(db, { name: "harbour djs" }))).toMatch(/already has an Evntly listing/);
  expect(await err(prepare(db, { name: "Totally Different", ig: "@HarbourDJs" }))).toMatch(/already has an Evntly listing/);

  // Do-not-contact, by prospect or by Instagram handle: refused.
  const dnc = (await db.query(`insert into public.vendor_prospects (do_not_contact, instagram) values (true, '@optedout') returning id`)).rows[0].id;
  expect(await err(prepare(db, { name: "Opted Out", prospect: dnc }))).toMatch(/do-not-contact/);
  expect(await err(prepare(db, { name: "Opted Out Too", ig: "instagram.com/optedout" }))).toMatch(/do-not-contact/);

  // An expired unclaimed draft makes way for a new one (revoked, not deleted).
  const old = await prepare(db, { name: "Late Bloom", expires: "now() - interval '1 day'" });
  await prepare(db, { name: "Late Bloom" });
  expect((await draftRow(db, old.id)).revoked_at).not.toBeNull();
});

it("a prepared draft's owner details are frozen (B1): no email swap, no identity edits", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db, { name: "Owner Co", ig: "@ownerco", email: "owner@biz.com", source: "owner_provided" });
  expect(await err(db.query(`update public.vendor_listing_drafts set email='attacker@x.com' where id='${a.id}'`))).toMatch(/can't be changed/);
  expect(await err(db.query(`update public.vendor_listing_drafts set email_source='owner_provided', email=null where id='${a.id}'`))).toMatch(/can't be changed/);
  expect(await err(db.query(`update public.vendor_listing_drafts set prepared_identity='{"instagram":"@attacker"}' where id='${a.id}'`))).toMatch(/can't be changed/);
  expect(await err(db.query(`update public.vendor_listing_drafts set origin='self' where id='${a.id}'`))).toMatch(/origin/);
  // The listing copy can still be edited by the owner…
  await db.exec(`update public.vendor_listing_drafts set data = data || '{"instagram":"@attacker","businessName":"Hijack"}' where id='${a.id}'`);
  // …but the snapshot the admin checks against stays as prepared.
  expect((await draftRow(db, a.id)).prepared_identity).toMatchObject({ businessName: "Owner Co", instagram: "@ownerco" });
  // And a self draft can't be turned into a prepared one.
  const self = (await db.query(`insert into public.vendor_listing_drafts (token_hash) values ('${hash()}') returning id`)).rows[0].id;
  expect(await err(db.query(`update public.vendor_listing_drafts set origin='assisted' where id='${self}'`))).toMatch(/origin/);
});

it("claim: single use, bound to the current link, one per account, ownership decided by the database", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);

  const a = await prepare(db);
  expect(await reserve(db, a.id, B, "bob@dj.com.au", "f".repeat(64))).toMatchObject({ status: "replaced" });
  expect(await reserve(db, a.id, B, "bob@dj.com.au", null)).toMatchObject({ status: "forbidden" });
  expect(await reserve(db, a.id, B, "bob@dj.com.au", a.token)).toMatchObject({ status: "claimed", ownership_method: "channel_code", ownership_code: "K7M2PQ" });
  expect(await reserve(db, a.id, A, "alice@photo.com.au", a.token)).toMatchObject({ status: "taken" });
  expect(await reserve(db, a.id, B, "bob@dj.com.au", null, "ZZZZZZ")).toMatchObject({ status: "resumed", ownership_code: "K7M2PQ" }); // retry, no link needed
  // One open claim per account.
  const a2 = await prepare(db);
  expect(await reserve(db, a2.id, B, "bob@dj.com.au", a2.token)).toMatchObject({ status: "other_claim" });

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

  // An account that already has a listing can't claim (one listing per account).
  const C8 = "00000000-0000-0000-0000-0000000000c8";
  await db.exec(`insert into auth.users (id, email) values ('${C8}', 'has@listing.com')`);
  await listing(db, C8, "approved");
  const h = await prepare(db);
  expect(await reserve(db, h.id, C8, "has@listing.com", h.token)).toMatchObject({ status: "has_listing" });

  // Revoked, expired, replaced links can't be claimed.
  const C7 = "00000000-0000-0000-0000-0000000000c7";
  await db.exec(`insert into auth.users (id, email) values ('${C7}', 'new@user.com')`);
  const d = await prepare(db);
  await db.exec(`update public.vendor_listing_drafts set revoked_at = now() where id='${d.id}'`);
  expect(await reserve(db, d.id, C7, "new@user.com", d.token)).toMatchObject({ status: "closed" });
  const e = await prepare(db);
  await db.exec(`update public.vendor_listing_drafts set expires_at = now() - interval '1 second' where id='${e.id}'`);
  expect(await reserve(db, e.id, C7, "new@user.com", e.token)).toMatchObject({ status: "closed" });
  const f = await prepare(db);
  await db.exec(`update public.vendor_listing_drafts set token_hash = '${hash()}' where id='${f.id}'`);
  expect(await reserve(db, f.id, C7, "new@user.com", f.token)).toMatchObject({ status: "replaced" });

  // Self drafts: whoever holds the link, whatever email they sign up with.
  const self = (await db.query(`insert into public.vendor_listing_drafts (token_hash, email) values ('${hash()}', 'saved@me.com') returning id, token_hash`)).rows[0];
  expect(await reserve(db, self.id, C7, "new@user.com", self.token_hash)).toMatchObject({ status: "claimed", ownership_method: null });
});

it("the claimant proves ownership by typing the code sent to the business's channel (5 tries)", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  expect(await code(db, A, "K7M2PQ")).toBe("none"); // not their claim
  expect(await code(db, B, "AAAAAA")).toBe("wrong");
  expect(await code(db, B, "k7m2pq")).toBe("verified");
  expect((await draftRow(db, a.id)).ownership_verified_at).not.toBeNull();
  expect(await code(db, B, "K7M2PQ")).toBe("none"); // already done

  const b = await prepare(db);
  await reserve(db, b.id, A, "alice@photo.com.au", b.token);
  for (let i = 0; i < 4; i++) expect(await code(db, A, "AAAAAA")).toBe("wrong");
  expect(await code(db, A, "AAAAAA")).toBe("locked");
  expect(await code(db, A, "K7M2PQ")).toBe("locked"); // even the right code, once locked
  expect((await draftRow(db, b.id)).ownership_verified_at).toBeNull();
  const ev = (await db.query(`select count(*)::int n from public.vendor_listing_draft_events where draft_id='${b.id}' and action='code_failed'`)).rows[0].n;
  expect(ev).toBe(5);
});

it("the listing is linked in its own transaction; only stale, unrejected claims are released (B2, S2)", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  const sp = await listing(db, B);
  expect((await draftRow(db, a.id)).provider_id).toBe(sp);
  expect(await reserve(db, a.id, B, "bob@dj.com.au", a.token)).toMatchObject({ status: "saved", provider_id: sp }); // retry after a lost reply

  // There is no release the app can call.
  expect((await db.query(`select to_regprocedure('public.release_listing_draft(uuid,uuid,text)') as f`)).rows[0].f).toBeNull();

  // Fresh claim (a request may still be creating the listing): never released.
  const fresh = await prepare(db);
  await reserve(db, fresh.id, A, "alice@photo.com.au", fresh.token);
  expect((await db.query(`select public.release_stale_draft_claims() as n`)).rows[0].n).toBe(0);

  // A rejected claim (impostor's listing deleted) is skipped and doesn't stop the sweep (S2).
  const C3 = "00000000-0000-0000-0000-0000000000c3";
  await db.exec(`insert into auth.users (id, email) values ('${C3}', 'imp@x.com')`);
  const rej = await prepare(db);
  await reserve(db, rej.id, C3, "imp@x.com", rej.token);
  const impSp = await listing(db, C3);
  await db.exec(`update public.vendor_listing_drafts set ownership_rejected_at=now(), ownership_note='look-alike account' where id='${rej.id}'`);
  await db.exec(`delete from public.service_providers where id='${impSp}'`);
  await ageClaim(db, rej.id, "3 hours");
  await ageClaim(db, fresh.id, "3 hours");
  expect((await db.query(`select public.release_stale_draft_claims() as n`)).rows[0].n).toBe(1);
  expect(await draftRow(db, fresh.id)).toMatchObject({ claimed_by: null, claimed_at: null, ownership_method: null, ownership_code: null, ownership_attempts: 0 });
  expect((await draftRow(db, rej.id)).claimed_by).toBe(C3); // rejected claim stays, keeps blocking
  expect((await draftRow(db, a.id)).claimed_by).toBe(B); // linked claim untouched
});

it("claimed prepared drafts can't be deleted, rewritten or un-decided", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  await listing(db, B);

  expect(await err(db.query(`delete from public.vendor_listing_drafts where id='${a.id}'`))).toMatch(/can't be deleted/);
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by='${A}' where id='${a.id}'`))).toMatch(/can't be rewritten/);
  expect(await err(db.query(`update public.vendor_listing_drafts set ownership_code='ABCDEF' where id='${a.id}'`))).toMatch(/can't be rewritten/);
  expect(await err(db.query(`update public.vendor_listing_drafts set provider_id=null where id='${a.id}'`))).toMatch(/can't be rewritten/);
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_at=null, claimed_by=null where id='${a.id}'`))).toMatch(/can't be released|Only a claimed draft/);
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
  expect(await draftRow(db, a.id)).toMatchObject({ provider_id: null, claimed_by: B });
  expect(await err(db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${B}', 'Again', 'approved')`))).toMatch(/proven they own/);
  const b = await prepare(db);
  await reserve(db, b.id, A, "alice@photo.com.au", b.token);
  await listing(db, A);
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by=null where id='${b.id}'`))).toMatch(/can't be rewritten/);
  await db.exec(`delete from public.service_providers where owner_user_id='${A}'; delete from public.users where id='${A}'; delete from auth.users where id='${A}'`);
  expect((await draftRow(db, b.id)).claimed_by).toBeNull();
});

it("approval gate: update, insert and owner change, by listing or claimant; only verification opens it", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  await reserve(db, a.id, B, "bob@dj.com.au", a.token);
  const sp = await listing(db, B);
  expect(await err(db.query(`update public.service_providers set status='approved' where id='${sp}'`))).toMatch(/proven they own/);
  await db.exec(`update public.service_providers set status='pending_review' where id='${sp}'`);
  expect(await err(db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${B}', 'X', 'approved')`))).toMatch(/proven they own/);
  const live = await listing(db, ADMIN, "approved");
  expect(await err(db.query(`update public.service_providers set owner_user_id='${B}' where id='${live}'`))).toMatch(/proven they own/);

  expect(await code(db, B, "K7M2PQ")).toBe("verified");
  await db.exec(`update public.service_providers set status='approved' where id='${sp}'`);

  const b = await prepare(db, { email: "alice@photo.com.au", source: "owner_provided" });
  await reserve(db, b.id, A, "alice@photo.com.au", b.token);
  const spA = await listing(db, A);
  await db.exec(`update public.service_providers set status='approved' where id='${spA}'`);
});

it("previous app version keeps working on the migrated database (S8)", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  // Old app: prepare with an email (no source).
  const id = (
    await db.query(
      `insert into public.vendor_listing_drafts (token_hash, origin, email, created_by, permission_note, permission_at, data)
       values ('${hash()}', 'assisted', 'alice@photo.com.au', '${ADMIN}', 'Phone call: yes please', now(), '{"businessName":"Old App Co","instagram":"@oldapp"}') returning id`
    )
  ).rows[0].id;
  expect(await draftRow(db, id)).toMatchObject({ email_source: "owner_provided", prepared_identity: { businessName: "Old App Co", instagram: "@oldapp" } });
  // Old app: create the listing, then mark the draft claimed in one update.
  const sp = await listing(db, A);
  await db.exec(`update public.vendor_listing_drafts set claimed_by='${A}', claimed_at=now(), provider_id='${sp}' where id='${id}'`);
  expect(await draftRow(db, id)).toMatchObject({ ownership_method: "email_match" });
  // Never for published or missing emails.
  const b = await prepare(db, { email: "hello@x.com", source: "published" });
  expect(await err(db.query(`update public.vendor_listing_drafts set claimed_by='${B}', claimed_at=now() where id='${b.id}'`))).toMatch(/claim_ownership/);
});

it("drafts, audit log and RPCs are service-role only", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, up]);
  const a = await prepare(db);
  for (const who of ["anon", A, ADMIN]) {
    expect(await as(who, () => err(db.query(`select * from public.vendor_listing_draft_events`)))).toMatch(/permission denied/);
    expect(await as(who, () => err(db.query(`select * from public.vendor_listing_drafts`)))).toMatch(/permission denied/);
    expect(await as(who, () => err(reserve(db, a.id, A, "alice@photo.com.au", a.token)))).toMatch(/permission denied/);
    expect(await as(who, () => err(code(db, A, "K7M2PQ")))).toMatch(/permission denied/);
    expect(await as(who, () => err(db.query(`select public.release_stale_draft_claims()`)))).toMatch(/permission denied/);
  }
  expect(await err(db.query(`insert into public.vendor_listing_draft_events (draft_id, action) values ('${a.id}', 'hacked')`))).toMatch(/check/);
  await db.exec(`delete from public.vendor_listing_drafts where id='${a.id}'`); // unclaimed: allowed (purge)
  expect((await db.query(`select count(*)::int n from public.vendor_listing_draft_events`)).rows[0].n).toBe(2); // history kept
});

it("rollback keeps the gate, guard and history; revokes drafts the old app can't handle (S9)", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const open = await prepare(db);
  const published = await prepare(db, { email: "hello@x.com", source: "published" });
  const given = await prepare(db, { email: "owner@x.com", source: "owner_provided" });
  const claimed = await prepare(db);
  await reserve(db, claimed.id, B, "bob@dj.com.au", claimed.token);
  const sp = await listing(db, B);
  await db.exec(down);

  expect((await draftRow(db, open.id)).revoked_at).not.toBeNull();
  expect((await draftRow(db, published.id)).revoked_at).not.toBeNull();
  expect((await draftRow(db, given.id)).revoked_at).toBeNull();
  expect(await err(db.query(`update public.service_providers set status='approved' where id='${sp}'`))).toMatch(/proven they own/);
  expect(await err(db.query(`delete from public.vendor_listing_drafts where id='${claimed.id}'`))).toMatch(/can't be deleted/);
  expect(
    await err(db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at) values ('${hash()}', 'assisted', '${ADMIN}', 'IG DM reply: yes please', now())`))
  ).toMatch(/need the owner's email/);
  await db.exec(`update public.vendor_listing_drafts set ownership_verified_at=now(), ownership_note='IG DM from @studio' where id='${claimed.id}'`);
  await db.exec(`update public.service_providers set status='approved' where id='${sp}'`);
  expect(await err(db.query(`select public.verify_ownership_code('${B}', 'K7M2PQ')`))).toMatch(/does not exist/);
});

it("re-review fixes: handle normalisation, locked claims kept, no false release events, legacy backfill", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);
  const norm = async (v: string) => (await db.query(`select public.normalize_instagram(${q(v)}) as h`)).rows[0].h;
  expect(await norm("@Rosalia.Studio")).toBe("rosalia.studio");
  expect(await norm("https://m.instagram.com/mtwo/?hl=en")).toBe("mtwo");
  expect(await norm("http://instagr.am/foo")).toBe("foo");
  expect(await norm("https://example.com/about")).toBeNull(); // other URLs never collide
  expect(await norm("http://m.instagram.com/")).toBeNull();
  await prepare(db, { name: "M One", ig: "https://m.instagram.com/mone" });
  await prepare(db, { name: "M Two", ig: "https://m.instagram.com/mtwo" }); // no false duplicate
  await prepare(db, { name: "Site One", ig: "https://one.example.com" });
  await prepare(db, { name: "Site Two", ig: "https://two.example.com" });

  // A claim locked after 5 wrong codes is never reset by the sweeper.
  const a = await prepare(db);
  await reserve(db, a.id, A, "alice@photo.com.au", a.token);
  for (let i = 0; i < 5; i++) await code(db, A, "AAAAAA");
  await ageClaim(db, a.id, "3 hours");
  expect((await db.query(`select public.release_stale_draft_claims() as n`)).rows[0].n).toBe(0);
  expect(await draftRow(db, a.id)).toMatchObject({ claimed_by: A, ownership_attempts: 5 });

  // The listing trigger only aborts for a release during its own transaction.
  const b = await prepare(db);
  await reserve(db, b.id, B, "bob@dj.com.au", b.token);
  await ageClaim(db, b.id, "3 hours");
  expect((await db.query(`select public.release_stale_draft_claims() as n`)).rows[0].n).toBe(1);
  await db.exec(`update public.vendor_listing_draft_events set created_at = now() - interval '5 minutes' where action = 'claim_released'`);
  await listing(db, B); // an ordinary listing minutes later is fine
});

it("migration links legacy claims the previous app left unlinked", { timeout: 60_000 }, async () => {
  const pre = `${prereqs}`;
  const { db } = await setupDb([pre, drafts]);
  const sp = (await db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${A}', 'Legacy', 'draft') returning id`)).rows[0].id;
  for (let i = 0; i < 2; i++) {
    await db.exec(`insert into public.vendor_listing_drafts (token_hash, claimed_by, claimed_at) values ('${hash()}', '${A}', now())`);
  }
  await db.exec(up); // would fail on the unique open-claim index without the backfill
  expect((await db.query(`select count(*)::int n from public.vendor_listing_drafts where claimed_by='${A}' and provider_id='${sp}'`)).rows[0].n).toBe(2);
});
