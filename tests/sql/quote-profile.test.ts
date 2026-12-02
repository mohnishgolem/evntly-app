import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261206090000_quote_profile, offline in PGlite. Never against production.
const prereqs = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  alter table public.users add column created_at timestamptz default now();
  alter table public.service_providers add column pricing_model text not null default 'hourly';
  -- Production hides columns by granting select per column, not on the table.
  revoke select on public.service_providers from anon, authenticated;
  grant select (id, name, status, pricing_model, owner_user_id) on public.service_providers to anon, authenticated;
  grant update on public.service_providers to authenticated;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, vendor_id text, user_id uuid, source text,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, source text, campaign text, detail text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text, source text, status text);
  create table public.portfolio_items (id bigserial primary key, provider_id text, created_at timestamptz default now());
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true, created_at timestamptz default now());
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid, created_at timestamptz default now());
  -- Same shape as submit_listing_for_review (19 Nov / B4): its package check is patched.
  create function public.submit_listing_for_review(p_provider_id text) returns text language plpgsql security definer set search_path to '' as $f$
  declare c record;
  begin
    select * into c from public.listing_completion(p_provider_id);
    if c.photos < 3 then raise exception 'Add at least 3 photos of your work first (you have %).', c.photos using errcode = 'P0001'; end if;
    if c.packages < 1 then
      raise exception 'Add at least one package first.' using errcode = 'P0001';
    end if;
    update public.service_providers set status = 'pending_review' where id = p_provider_id;
    return 'pending_review';
  end;
  $f$;
  create function public.listing_completion(p_provider_id text) returns table (photos integer, packages integer, complete boolean) language sql as $f$ select 0, 0, false $f$;
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const up = readMigration("migrations/20261206090000_quote_profile.sql");
const down = readMigration("rollbacks/20261206090000_quote_profile.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const A = "00000000-0000-0000-0000-0000000000a1";
const B = "00000000-0000-0000-0000-0000000000b1";

type Db = Awaited<ReturnType<typeof setupDb>>["db"];
async function listing(db: Db, o: { owner?: string; model?: string; photos?: number; packages?: number; profile?: boolean; status?: string }) {
  const id = (
    await db.query(
      `insert into public.service_providers (owner_user_id, name, status, pricing_model) values ('${o.owner ?? A}', 'Studio', '${o.status ?? "draft"}', '${o.model ?? "quote"}') returning id`
    )
  ).rows[0].id as string;
  for (let i = 0; i < (o.photos ?? 3); i++) await db.exec(`insert into public.portfolio_items (provider_id) values ('${id}')`);
  for (let i = 0; i < (o.packages ?? 0); i++) await db.exec(`insert into public.vendor_packages (provider_id) values ('${id}')`);
  if (o.profile)
    await db.exec(`update public.service_providers set quote_services = '{Ceremony styling,Arbours,Table centrepieces}', quote_needs = 'Date, venue and guest numbers', quote_reply_hours = 24 where id='${id}'`);
  return id;
}
const complete = async (db: Db, id: string) => (await db.query(`select * from public.listing_completion('${id}')`)).rows[0].complete;

it("complete = 3 photos AND (a package OR, for quote pricing, a complete quote profile)", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, up]);
  const matrix: [Parameters<typeof listing>[1], boolean][] = [
    [{ model: "quote", photos: 3, packages: 0, profile: true }, true],
    [{ model: "quote", photos: 3, packages: 1, profile: false }, true],
    [{ model: "quote", photos: 3, packages: 0, profile: false }, false],
    [{ model: "quote", photos: 2, packages: 0, profile: true }, false], // photos stay at 3
    [{ model: "hourly", photos: 3, packages: 0, profile: true }, false], // profile is for quote pricing only
    [{ model: "from", photos: 3, packages: 1, profile: false }, true],
    [{ model: "fixed", photos: 0, packages: 1, profile: false }, false],
  ];
  for (const [o, want] of matrix) expect(await complete(db, await listing(db, o)), JSON.stringify(o)).toBe(want);
  // Unknown listing: one row, not complete (never "no row" or null).
  expect((await db.query(`select * from public.listing_completion('nope')`)).rows).toEqual([{ photos: 0, packages: 0, complete: false }]);

  // Each part of the profile is needed.
  const id = await listing(db, { model: "quote", profile: true });
  for (const [col, bad] of [["quote_services", "'{One,Two}'"], ["quote_needs", "'Date'"], ["quote_reply_hours", "null"]]) {
    await db.exec(`update public.service_providers set quote_services = '{A1,B2,C3}', quote_needs = 'Date, venue and guests', quote_reply_hours = 24 where id='${id}'`);
    expect(await complete(db, id)).toBe(true);
    await db.exec(`update public.service_providers set ${col} = ${bad} where id='${id}'`);
    expect(await complete(db, id), col).toBe(false);
  }
});

it("services, needs and reply time are public; the price range is owner-only", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, up]);
  const id = await listing(db, { owner: A, profile: true });
  await db.exec(`insert into public.service_provider_quote_ranges (provider_id, range_min, range_max) values ('${id}', 1500, 3000)`);
  const pub = await as("anon", () => db.query(`select quote_services, quote_needs, quote_reply_hours from public.service_providers where id='${id}'`));
  expect(pub.rows[0].quote_reply_hours).toBe(24);
  for (const who of ["anon", B]) {
    expect(await as(who, () => err(db.query(`select * from public.service_provider_quote_ranges`)))).toMatch(/permission denied/);
  }
  // Owner reads and saves through the owner-only functions.
  expect((await as(A, () => db.query(`select * from public.my_quote_profile('${id}')`))).rows[0]).toMatchObject({ range_min: 1500, range_max: 3000 });
  expect((await as(B, () => db.query(`select * from public.my_quote_profile('${id}')`))).rows).toHaveLength(0);
  await as(A, () => db.query(`select public.save_quote_profile('${id}', array['  Arbours ','Arbours','x','Florals','Signage'], ' Date and venue please ', 12, null, null)`));
  expect((await db.query(`select quote_services, quote_needs, quote_reply_hours from public.service_providers where id='${id}'`)).rows[0]).toMatchObject({
    quote_needs: "Date and venue please",
    quote_reply_hours: 12,
  });
  expect((await db.query(`select count(*)::int n from public.service_provider_quote_ranges where provider_id='${id}'`)).rows[0].n).toBe(0); // cleared
  expect((await db.query(`select cardinality(quote_services) n from public.service_providers where id='${id}'`)).rows[0].n).toBe(3); // trimmed, deduped, "x" dropped
  expect(await as(B, () => err(db.query(`select public.save_quote_profile('${id}', array['A1','B2','C3'], 'Date and venue', 24, null, null)`)))).toMatch(/Not your listing/);
  expect(await as(A, () => err(db.query(`select public.save_quote_profile('${id}', array['A1','B2','C3'], 'Date and venue', 24, 5000, 100)`)))).toMatch(/quote_ranges_order/);
  expect(await err(db.query(`update public.service_providers set quote_reply_hours = 500 where id='${id}'`))).toMatch(/check/);
});

it("funnels count a quote-profile listing as completed; rollback restores the old rule", { timeout: 60_000 }, async () => {
  const { db, as } = await setupDb([prereqs, drafts, up]);
  await db.exec(`update auth.users set email_confirmed_at = now()`);
  await listing(db, { owner: A, model: "quote", profile: true, status: "approved" });
  await listing(db, { owner: B, model: "quote", profile: false, status: "approved" });
  const rows = (await as(ADMIN, () => db.query(`select * from public.admin_verified_vendor_funnel() where not is_test`))).rows;
  expect(rows.reduce((s, r) => s + r.completed, 0)).toBe(1);
  expect(rows.reduce((s, r) => s + r.approved, 0)).toBe(2);

  await db.exec(down);
  const id = (await db.query(`select id from public.service_providers where owner_user_id='${A}'`)).rows[0].id;
  expect(await complete(db, id)).toBe(false); // back to 3 photos + 1 package
  const after = (await as(ADMIN, () => db.query(`select * from public.admin_verified_vendor_funnel() where not is_test`))).rows;
  expect(after.reduce((s, r) => s + r.completed, 0)).toBe(0);
});

it("submitting accepts a quote profile instead of a package; other checks unchanged; rollback restores", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, up]);
  const submit = (id: string) => db.query(`select public.submit_listing_for_review('${id}') as r`);
  const quote = await listing(db, { model: "quote", photos: 3, packages: 0, profile: true });
  expect((await submit(quote)).rows[0].r).toBe("pending_review");
  expect(await err(submit(await listing(db, { model: "hourly", photos: 3, packages: 0, profile: true })))).toMatch(/at least one package/);
  expect(await err(submit(await listing(db, { model: "quote", photos: 2, packages: 0, profile: true })))).toMatch(/3 photos/);
  // Re-running the migration doesn't double-patch.
  await db.exec(up);
  expect((await db.query(`select count(*)::int n from regexp_matches(pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure), 'not c.complete', 'g')`)).rows[0].n).toBe(1);
  await db.exec(down);
  expect(await err(submit(await listing(db, { model: "quote", photos: 3, packages: 0, profile: false })))).toMatch(/at least one package/);
  expect(await db.query(`select pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure) d`).then((r) => r.rows[0].d)).not.toMatch(/not c.complete/);
});

it("price display: vendor-controlled; the private range is public only after an explicit opt-in", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, up]);
  const id = await listing(db, { owner: A, profile: true });
  const save = (who: string, display: string, priceFrom: number | null, min: number | null, max: number | null, publish: boolean) =>
    as(who, () =>
      db.query(
        `select public.save_quote_profile('${id}', array['Arbours','Florals','Signage'], 'Date, venue and guests', 24, ${min}, ${max}, '${display}', ${priceFrom}, ${publish})`
      )
    );
  const pub = async () =>
    (await as("anon", () => db.query(`select price_display, price_from, public_range_min, public_range_max from public.service_providers where id='${id}'`))).rows[0];

  // Default: custom quote, nothing public; a private range saved stays private.
  await save(A, "quote", null, 1500, 3000, false);
  expect(await pub()).toEqual({ price_display: "quote", price_from: null, public_range_min: null, public_range_max: null });
  // Choosing "range" without the explicit tick is refused (and publishes nothing).
  expect(await err(save(A, "range", null, 1500, 3000, false))).toMatch(/confirm you want it shown/);
  expect((await pub()).public_range_min).toBeNull();
  // With the tick, the range becomes public.
  await save(A, "range", null, 1500, 3000, true);
  expect(await pub()).toMatchObject({ price_display: "range", public_range_min: 1500, public_range_max: 3000 });
  // Switching to a starting price clears the public range; the private range is kept.
  await save(A, "from", 900, 1500, 3000, false);
  expect(await pub()).toEqual({ price_display: "from", price_from: 900, public_range_min: null, public_range_max: null });
  expect((await as(A, () => db.query(`select * from public.my_quote_profile('${id}')`))).rows[0]).toMatchObject({ range_min: 1500, display: "from", range_public: false });
  expect(await err(save(A, "from", null, null, null, false))).toMatch(/starting price/);
  // Another vendor can't change it; nobody can write the public columns to an inconsistent state.
  expect(await err(save(B, "range", null, 1, 2, true))).toMatch(/Not your listing/);
  expect(await err(db.query(`update public.service_providers set public_range_min = 10 where id='${id}'`))).toMatch(/price_display_fields/);
  expect(await err(db.query(`update public.service_providers set price_display='quote', price_from = 500 where id='${id}'`))).toMatch(/price_display_fields/);
});

it("an existing private range is never published by the migration (re-run included)", { timeout: 60_000 }, async () => {
  const { db, as } = await setupDb([prereqs, drafts, up]);
  const id = await listing(db, { owner: A, profile: true });
  await db.exec(`insert into public.service_provider_quote_ranges (provider_id, range_min, range_max) values ('${id}', 1000, 2000)`);
  await db.exec(up);
  expect((await as("anon", () => db.query(`select public_range_min, price_display from public.service_providers where id='${id}'`))).rows[0]).toEqual({
    public_range_min: null,
    price_display: null,
  });
});
