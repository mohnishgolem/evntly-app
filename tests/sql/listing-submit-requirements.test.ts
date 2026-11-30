import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261203090000_listing_submit_requirements, offline in PGlite. Never against production.
// listing_completion and has_current_legal_acceptance are stand-ins with the
// same signatures as 20261119090000 and 20261029090000.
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
const up = readMigration("migrations/20261203090000_listing_submit_requirements.sql");
const down = readMigration("rollbacks/20261203090000_listing_submit_requirements.down.sql");

const A = "00000000-0000-0000-0000-0000000000a1";
const B = "00000000-0000-0000-0000-0000000000b1";
const GOOD_ABN = "53004085616"; // valid check digits
const BAD_ABN = "12345678901";

type Db = Awaited<ReturnType<typeof setupDb>>["db"];
const listing = async (db: Db, owner = A, abn: string | null = null) =>
  (await db.query(`insert into public.service_providers (owner_user_id, name, status, abn) values ('${owner}', 'Harbourlight', 'draft', ${abn ? `'${abn}'` : "null"}) returning id`)).rows[0].id as string;
const complete = (db: Db, id: string) =>
  db.exec(`insert into public.portfolio_items (provider_id) values ('${id}'), ('${id}'), ('${id}'); insert into public.vendor_packages (provider_id) values ('${id}')`);
const agree = (db: Db, user = A) => db.exec(`insert into public.legal_consents values ('${user}', 'vendor_agreement', 'accepted')`);

it("checks ABNs with the ATO check digits", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, up]);
  const v = async (abn: string | null) => (await db.query(`select public.is_valid_abn(${abn === null ? "null" : `'${abn}'`}) as ok`)).rows[0].ok;
  expect(await v(GOOD_ABN)).toBe(true);
  expect(await v("51824753556")).toBe(true);
  expect(await v(BAD_ABN)).toBe(false);
  expect(await v("5300408561")).toBe(false);
  expect(await v("53 004 085 616")).toBe(false); // the app stores digits only
  expect(await v(null)).toBe(false);
});

it("a listing can be saved without an ABN, but not submitted until ABN, agreement, photos and a package", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, up]);
  const id = await listing(db);
  const blockers = async () => (await db.query(`select public.listing_submit_blockers('${id}') as b`)).rows[0].b;
  expect(await blockers()).toEqual(["abn", "agreement", "photos", "package"]);
  const submit = () => as(A, () => db.query(`select public.submit_listing_for_review('${id}') as s`));

  expect(await err(submit())).toMatch(/Add your ABN first/);
  await db.exec(`update public.service_providers set abn = '${GOOD_ABN}' where id = '${id}'`);
  expect(await err(submit())).toMatch(/Vendor Service Agreement/);
  await agree(db);
  expect(await err(submit())).toMatch(/3 photos/);
  await complete(db, id);
  expect(await blockers()).toEqual([]);
  expect((await submit()).rows[0].s).toBe("pending_review");
  // Someone else can't submit it.
  expect(await as(B, () => err(db.query(`select public.submit_listing_for_review('${id}')`)))).toMatch(/not found/);
});

it("no listing is approved without a valid ABN and the owner's agreement; live listings keep their ABN", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, up]);
  const id = await listing(db, A, null);
  await complete(db, id);
  expect(await err(db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`))).toMatch(/no valid ABN/);
  await db.exec(`update public.service_providers set abn = '${GOOD_ABN}' where id = '${id}'`);
  expect(await err(db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`))).toMatch(/Vendor Service Agreement/);
  await agree(db);
  await db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`);

  // Live: other edits fine, removing the ABN or moving it to an owner without the agreement is not.
  await db.exec(`update public.service_providers set name = 'Harbourlight Studio' where id = '${id}'`);
  expect(await err(db.exec(`update public.service_providers set abn = null where id = '${id}'`))).toMatch(/no valid ABN/);
  expect(await err(db.exec(`update public.service_providers set owner_user_id = '${B}' where id = '${id}'`))).toMatch(/Vendor Service Agreement/);
  // Inserting an approved listing directly is held to the same rule; samples are exempt.
  expect(await err(db.exec(`insert into public.service_providers (owner_user_id, name, status) values ('${A}', 'X', 'approved')`))).toMatch(/no valid ABN/);
  await db.exec(`insert into public.service_providers (name, status, is_demo) values ('Sample', 'approved', true)`);
});

it("existing live listings without an ABN aren't touched until their status or ABN changes", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs]);
  const id = (await db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${A}', 'Old', 'approved') returning id`)).rows[0].id;
  await db.exec(up);
  await db.exec(`update public.service_providers set name = 'Old Co' where id = '${id}'`);
  expect((await db.query(`select status from public.service_providers where id = '${id}'`)).rows[0].status).toBe("approved");
});

it("keeps the claim ownership gate working beside it", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, up]);
  // A stand-in with the same shape as enforce_claim_ownership_on_approval.
  await db.exec(`create table public.vendor_listing_drafts (provider_id text, origin text, claimed_at timestamptz, ownership_verified_at timestamptz);
    create function public.claim_gate() returns trigger language plpgsql as $$ begin
      if new.status = 'approved' and exists (select 1 from public.vendor_listing_drafts d where d.provider_id = new.id and d.origin = 'assisted' and d.claimed_at is not null and d.ownership_verified_at is null)
      then raise exception 'owner hasn''t proven they own the business'; end if; return new; end $$;
    create trigger trg_service_providers_claim_ownership_gate before insert or update of status, owner_user_id on public.service_providers for each row execute function public.claim_gate();`);
  const id = await listing(db, A, GOOD_ABN);
  await complete(db, id);
  await agree(db);
  await db.exec(`insert into public.vendor_listing_drafts values ('${id}', 'assisted', now(), null)`);
  expect(await err(db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`))).toMatch(/own the business/);
  await db.exec(`update public.vendor_listing_drafts set ownership_verified_at = now()`);
  await db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`);
});

it("uses listing_completion's complete flag: a quote-priced listing without a package can be submitted", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, up]);
  // Stand-in for feat/quote-profile (20261206): a quote profile counts instead of a package.
  await db.exec(`create or replace function public.listing_completion(p_provider_id text) returns table (photos integer, packages integer, complete boolean)
    language sql stable security definer set search_path to '' as $$
    select p.n, k.n, (p.n >= 3 and (k.n >= 1 or sp.pricing_model = 'quote'))
    from public.service_providers sp,
         (select count(*)::int as n from public.portfolio_items where provider_id = p_provider_id) p,
         (select count(*)::int as n from public.vendor_packages where provider_id = p_provider_id and active) k
    where sp.id = p_provider_id; $$`);
  await agree(db);
  const quote = (await db.query(`insert into public.service_providers (owner_user_id, name, status, abn, pricing_model) values ('${A}', 'Quote Co', 'draft', '${GOOD_ABN}', 'quote') returning id`)).rows[0].id;
  const fixed = (await db.query(`insert into public.service_providers (owner_user_id, name, status, abn, pricing_model) values ('${A}', 'Fixed Co', 'draft', '${GOOD_ABN}', 'from') returning id`)).rows[0].id;
  for (const id of [quote, fixed]) await db.exec(`insert into public.portfolio_items (provider_id) values ('${id}'), ('${id}'), ('${id}')`);

  expect((await db.query(`select public.listing_submit_blockers('${quote}') as b`)).rows[0].b).toEqual([]);
  expect((await db.query(`select public.listing_submit_blockers('${fixed}') as b`)).rows[0].b).toEqual(["package"]);
  expect((await as(A, () => db.query(`select public.submit_listing_for_review('${quote}') as s`))).rows[0].s).toBe("pending_review");
  expect(await as(A, () => err(db.query(`select public.submit_listing_for_review('${fixed}')`)))).toMatch(/^Add at least one package first\.$|Add at least one package first\./);
  // The exact line feat/quote-profile's migration looks for.
  expect(up).toContain("if c.packages < 1 and not c.complete then");
});

it("rolls back to the photos-and-package submit", { timeout: 60_000 }, async () => {
  const { db, as } = await setupDb([prereqs, readMigration("migrations/20261203090000_listing_submit_requirements.sql")]);
  await db.exec(down);
  const id = await listing(db);
  await complete(db, id);
  expect((await as(A, () => db.query(`select public.submit_listing_for_review('${id}') as s`))).rows[0].s).toBe("pending_review");
  await db.exec(`update public.service_providers set status = 'approved' where id = '${id}'`);
  expect((await db.query(`select count(*)::int as n from pg_proc where proname in ('is_valid_abn', 'listing_submit_blockers', 'enforce_listing_paperwork_on_approval')`)).rows[0].n).toBe(0);
});
