import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261205090000_business_email_verification, offline in PGlite. Never against production.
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
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid(), instagram text, email text, do_not_contact boolean not null default false);
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const claim = readMigration("migrations/20261201090000_claim_ownership_verification.sql");
const up = readMigration("migrations/20261205090000_business_email_verification.sql");
const down = readMigration("rollbacks/20261205090000_business_email_verification.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const OWNER = "00000000-0000-0000-0000-0000000000e1"; // hello@rosalia.com.au
const OTHER = "00000000-0000-0000-0000-0000000000e2"; // someone@gmail.com
let n = 0;
const tok = () => String(++n).padStart(64, "0");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const q = (v: string | null) => (v === null ? "null" : `'${v.replace(/'/g, "''")}'`);
type Db = Awaited<ReturnType<typeof setupDb>>["db"];

async function setup() {
  const s = await setupDb([prereqs, drafts, claim, up]);
  await s.db.exec(`insert into auth.users (id, email) values ('${OWNER}', 'hello@rosalia.com.au'), ('${OTHER}', 'someone@gmail.com')`);
  return s;
}
/** Prepared draft (no claim email) with a business email + evidence, claimed by `user`. */
async function claimed(db: Db, o: { website?: string; email?: string | null; evidence?: string | null; user?: string; userEmail?: string; name?: string } = {}) {
  const token = tok();
  const data = JSON.stringify({ businessName: o.name ?? `Rosalia ${n}`, website: o.website ?? "https://www.rosalia.com.au", serviceType: "florist" });
  const id = (
    await db.query(
      `select public.prepare_assisted_draft('${token}', ${q(data)}::jsonb, null, null, null, '${ADMIN}', 'IG DM reply: yes please', now(), now() + interval '30 days') as id`
    )
  ).rows[0].id as string;
  const email = o.email === undefined ? "hello@rosalia.com.au" : o.email;
  const evidence = o.evidence === undefined ? "https://rosalia.com.au/contact" : o.evidence;
  if (email) await db.exec(`update public.vendor_listing_drafts set business_email=${q(email)}, business_email_evidence_url=${q(evidence)} where id='${id}'`);
  await db.query(`select * from public.reserve_listing_draft('${id}', '${o.user ?? OTHER}', '${o.userEmail ?? "someone@gmail.com"}', '${token}', 'K7M2PQ')`);
  return id;
}
const trust = async (db: Db, id: string) => (await db.query(`select * from public.business_email_trust('${id}')`)).rows[0];
const start = async (db: Db, user: string, code: string) => (await db.query(`select * from public.start_business_email_challenge('${user}', '${sha(code)}')`)).rows[0];
const verify = async (db: Db, user: string, code: string) => (await db.query(`select public.verify_business_email_code('${user}', '${sha(code)}') as r`)).rows[0].r;
const row = async (db: Db, id: string) => (await db.query(`select * from public.vendor_listing_drafts where id='${id}'`)).rows[0];

it("trusts only an official-site business email on a non-shared domain with no duplicates", { timeout: 180_000 }, async () => {
  const { db, err } = await setup();
  expect(await trust(db, await claimed(db))).toMatchObject({ trusted: true });

  // Each condition on its own makes it untrusted (manual check).
  const cases: [Parameters<typeof claimed>[1], RegExp][] = [
    [{ email: null }, /no business email/],
    [{ email: "rosaliaflowers@gmail.com", website: "https://rosalia-a.com.au", name: "Case A" }, /shared or personal/],
    [{ email: "owner@bigpond.com", website: "https://rosalia-b.com.au", name: "Case B" }, /shared or personal/],
    [{ email: "hello@other-studio.com.au", website: "https://rosalia-c.com.au", name: "Case C" }, /doesn't match the official website/],
    [{ email: "hello@rosalia-d.com.au", website: "https://rosalia-d.com.au", evidence: "https://www.directory.com.au/rosalia", name: "Case D" }, /evidence page/],
    [{ email: "hello@rosalia-e.com.au", website: "", name: "Case E" }, /no official website/],
  ];
  for (const [o, why] of cases) {
    const s = await setup(); // fresh db per case: one open claim per account
    expect((await trust(s.db, await claimed(s.db, o))).reason).toMatch(why);
  }
  // Evidence and email must be recorded together.
  const id = await claimed(db, { email: null, name: "Pair" });
  expect(await err(db.query(`update public.vendor_listing_drafts set business_email='x@y.com' where id='${id}'`))).toMatch(/business_email_evidence/);
});

it("duplicate checks: another claim, another listing's account or do-not-contact on the domain", { timeout: 60_000 }, async () => {
  const a = await setup();
  const id = await claimed(a.db);
  const X = "00000000-0000-0000-0000-0000000000e3";
  await a.db.exec(`insert into auth.users (id, email) values ('${X}', 'x@x.com')`);
  await claimed(a.db, { user: X, userEmail: "x@x.com", name: "Rosalia Copy", website: "https://rosalia.com.au/shop" });
  expect((await trust(a.db, id)).reason).toMatch(/another claim/);

  const b = await setup();
  const id2 = await claimed(b.db);
  const Y = "00000000-0000-0000-0000-0000000000e4";
  await b.db.exec(`insert into auth.users (id, email) values ('${Y}', 'sales@rosalia.com.au'); insert into public.service_providers (owner_user_id, name, status) values ('${Y}', 'Rosalia Florals', 'approved')`);
  expect((await trust(b.db, id2)).reason).toMatch(/existing listing's account/);

  const c = await setup();
  const id3 = await claimed(c.db);
  await c.db.exec(`insert into public.vendor_prospects (email, do_not_contact) values ('info@rosalia.com.au', true)`);
  expect((await trust(c.db, id3)).reason).toMatch(/do-not-contact/);
});

it("code challenge: sent only to the trusted address, 30 minutes, 3 sends, 5 tries, then verified", { timeout: 60_000 }, async () => {
  const { db } = await setup();
  const id = await claimed(db);
  expect(await start(db, OTHER, "123456")).toMatchObject({ status: "sent", email: "hello@rosalia.com.au" });
  expect(await verify(db, OTHER, "000000")).toBe("wrong");
  expect(await verify(db, OWNER, "123456")).toBe("none"); // not their claim
  // Expired code: refused, then a fresh one works.
  await db.exec(`update public.vendor_listing_drafts set business_email_challenge_expires_at = now() - interval '1 minute' where id='${id}'`);
  expect(await verify(db, OTHER, "123456")).toBe("expired");
  expect(await start(db, OTHER, "654321")).toMatchObject({ status: "sent" });
  expect(await start(db, OTHER, "111111")).toMatchObject({ status: "sent" });
  expect(await start(db, OTHER, "222222")).toMatchObject({ status: "too_many" }); // 3 sends per claim
  expect(await verify(db, OTHER, "654321")).toBe("wrong"); // replaced by the latest code
  expect(await verify(db, OTHER, "111111")).toBe("verified");
  const r = await row(db, id);
  expect(r.ownership_verified_at).not.toBeNull();
  expect(r.ownership_note).toMatch(/business email challenge passed/);
  expect(r.business_email_challenge_hash).toBeNull();

  // Untrusted (shared domain): no code is ever sent.
  const s = await setup();
  await claimed(s.db, { email: "rosalia@gmail.com" });
  expect(await start(s.db, OTHER, "123456")).toMatchObject({ status: "untrusted", email: null });

  // Five wrong codes lock it (shared with the channel code tries).
  const l = await setup();
  await claimed(l.db);
  await start(l.db, OTHER, "123456");
  for (let i = 0; i < 4; i++) expect(await verify(l.db, OTHER, "000000")).toBe("wrong");
  expect(await verify(l.db, OTHER, "000000")).toBe("locked");
  expect(await verify(l.db, OTHER, "123456")).toBe("locked");
  expect(await start(l.db, OTHER, "999999")).toMatchObject({ status: "locked" });
});

it("signing up with exactly the trusted business email verifies; anything else doesn't", { timeout: 60_000 }, async () => {
  const { db } = await setup();
  const id = await claimed(db, { user: OWNER, userEmail: "hello@rosalia.com.au" });
  const login = async (user: string, email: string) => (await db.query(`select public.verify_by_business_email_login('${user}', '${email}') as r`)).rows[0].r;
  expect(await login(OWNER, "other@rosalia.com.au")).toBe("no");
  expect(await login(OTHER, "hello@rosalia.com.au")).toBe("no"); // not their claim / not their account
  expect(await login(OWNER, "HELLO@rosalia.com.au")).toBe("verified");
  expect((await row(db, id)).ownership_note).toMatch(/signed up with the trusted business email/);

  // Same address but a shared domain: never automatic.
  const s = await setup();
  const G = "00000000-0000-0000-0000-0000000000e5";
  await s.db.exec(`insert into auth.users (id, email) values ('${G}', 'rosalia@gmail.com')`);
  await claimed(s.db, { user: G, userEmail: "rosalia@gmail.com", email: "rosalia@gmail.com" });
  expect((await s.db.query(`select public.verify_by_business_email_login('${G}', 'rosalia@gmail.com') as r`)).rows[0].r).toBe("no");
});

it("business email is frozen once claimed; RPCs are service-role only; rollback keeps decisions", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setup();
  const id = await claimed(db);
  expect(await err(db.query(`update public.vendor_listing_drafts set business_email='me@evil.com', business_email_evidence_url='https://evil.com' where id='${id}'`))).toMatch(
    /can't be changed/
  );
  for (const who of ["anon", OTHER, ADMIN]) {
    expect(await as(who, () => err(db.query(`select * from public.business_email_trust('${id}')`)))).toMatch(/permission denied/);
    expect(await as(who, () => err(start(db, OTHER, "123456")))).toMatch(/permission denied/);
    expect(await as(who, () => err(verify(db, OTHER, "123456")))).toMatch(/permission denied/);
    expect(await as(who, () => err(db.query(`select * from public.shared_email_domains`)))).toMatch(/permission denied/);
  }
  await start(db, OTHER, "123456");
  expect(await verify(db, OTHER, "123456")).toBe("verified");
  await db.exec(down);
  expect((await row(db, id)).ownership_verified_at).not.toBeNull();
  expect(await err(db.query(`select public.business_email_trust('${id}')`))).toMatch(/does not exist/);
});
