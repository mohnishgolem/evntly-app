import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261219090000_abn_optional, offline in PGlite. Never against production.
// Vendors told Sai the ABN requirement puts them off (8 Dec 2026): a listing
// can now be submitted and approved without one. One that IS entered must
// still be a valid ABN (ATO check digits), at submit and at approval.
// Same stand-ins as listing-submit-requirements.test.ts.
const prereqs = `
  alter table public.service_providers add column abn text, add column pricing_model text;
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id uuid, provider_id text, status text, submitted_at timestamptz, updated_at timestamptz);
  create table public.legal_consents (user_id text, document text, status text);
  create function public.listing_completion(p_provider_id text) returns table (photos integer, packages integer, complete boolean)
    language sql stable security definer set search_path to '' as $$
    select p.n, k.n, (p.n >= 3 and k.n >= 1)
    from (select count(*)::int as n from public.portfolio_items where provider_id = p_provider_id) p,
         (select count(*)::int as n from public.vendor_packages where provider_id = p_provider_id and active) k; $$;
  create function public.has_current_legal_acceptance(p_user_id text, p_document text) returns boolean
    language sql stable security definer set search_path to '' as $$
    select exists (select 1 from public.legal_consents c where c.user_id = p_user_id and c.document = p_document and c.status = 'accepted'); $$;
  grant select, insert, update on public.service_providers to authenticated;
`;
const gate = readMigration("migrations/20261203090000_listing_submit_requirements.sql");
const up = readMigration("migrations/20261219090000_abn_optional.sql");
const down = readMigration("rollbacks/20261219090000_abn_optional.down.sql");

const A = "00000000-0000-0000-0000-0000000000a1";
const GOOD_ABN = "53004085616";
const BAD_ABN = "12345678901";

type Db = Awaited<ReturnType<typeof setupDb>>["db"];
const listing = async (db: Db, abn: string | null = null) =>
  (await db.query(`insert into public.service_providers (owner_user_id, name, status, abn) values ('${A}', 'Harbourlight', 'draft', ${abn ? `'${abn}'` : "null"}) returning id`)).rows[0].id as string;
const ready = (db: Db, id: string) =>
  db.exec(`insert into public.portfolio_items (provider_id) values ('${id}'), ('${id}'), ('${id}');
           insert into public.vendor_packages (provider_id) values ('${id}');
           insert into public.legal_consents values ('${A}', 'vendor_agreement', 'accepted')`);

it("a listing without an ABN can be submitted for review", { timeout: 60_000 }, async () => {
  const { db, as } = await setupDb([prereqs, gate, up]);
  const id = await listing(db);
  const blockers = async () => (await db.query(`select public.listing_submit_blockers('${id}') as b`)).rows[0].b;
  expect(await blockers()).toEqual(["agreement", "photos", "package"]);
  await ready(db, id);
  expect(await blockers()).toEqual([]);
  expect((await as(A, () => db.query(`select public.submit_listing_for_review('${id}') as s`))).rows[0].s).toBe("pending_review");
});

it("an ABN that is entered must still be valid to submit", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, gate, up]);
  const id = await listing(db, BAD_ABN);
  await ready(db, id);
  expect((await db.query(`select public.listing_submit_blockers('${id}') as b`)).rows[0].b).toEqual(["abn"]);
  expect(await err(as(A, () => db.query(`select public.submit_listing_for_review('${id}')`)))).toMatch(/ABN is not valid/);
  await db.exec(`update public.service_providers set abn = '${GOOD_ABN}' where id = '${id}'`);
  expect((await as(A, () => db.query(`select public.submit_listing_for_review('${id}') as s`))).rows[0].s).toBe("pending_review");
});

it("approval needs no ABN, refuses an invalid one, and a live listing can drop its ABN", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, gate, up]);
  const id = await listing(db);
  await ready(db, id);
  await db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`);
  expect(await err(db.exec(`update public.service_providers set abn = '${BAD_ABN}' where id = '${id}'`))).toMatch(/ABN is not valid/);
  await db.exec(`update public.service_providers set abn = '${GOOD_ABN}' where id = '${id}'`);
  await db.exec(`update public.service_providers set abn = null where id = '${id}'`);
  // The agreement is still required.
  const other = await listing(db);
  await db.exec(`delete from public.legal_consents`);
  expect(await err(db.exec(`update public.service_providers set status = 'approved' where id = '${other}'`))).toMatch(/Vendor Service Agreement/);
});

it("is re-runnable and refuses to run before the 3 Dec gate", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, gate, up]);
  await db.exec(up);
  const id = await listing(db);
  await ready(db, id);
  expect((await db.query(`select public.listing_submit_blockers('${id}') as b`)).rows[0].b).toEqual([]);

  const { db: bare, err } = await setupDb([prereqs]);
  expect(await err(bare.exec(up))).toMatch(/20261203090000/);
});

it("rolls back to requiring an ABN", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, gate, up, down]);
  const id = await listing(db);
  await ready(db, id);
  expect((await db.query(`select public.listing_submit_blockers('${id}') as b`)).rows[0].b).toEqual(["abn"]);
  expect(await err(as(A, () => db.query(`select public.submit_listing_for_review('${id}')`)))).toMatch(/Add your ABN first/);
  expect(await err(db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`))).toMatch(/no valid ABN/);
});
