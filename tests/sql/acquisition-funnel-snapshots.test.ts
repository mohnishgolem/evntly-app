import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261212090000_acquisition_funnel_snapshots: category coverage (live =
// approved + complete + genuine), nightly snapshot, recovery list; admin +
// MFA only. Offline in PGlite, never against production.
const prereqs = `
  alter table public.service_providers add column service_type text;
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create function public.listing_completion(p_provider_id text)
  returns table (photos integer, packages integer, complete boolean, min_photos integer, description_ok boolean, description_min integer)
  language sql stable security definer set search_path to '' as $$
    select p.n, k.n, p.n >= 3 and k.n >= 1, 3, true, 0
    from (select count(*)::int as n from public.portfolio_items where provider_id = p_provider_id) p,
         (select count(*)::int as n from public.vendor_packages where provider_id = p_provider_id and active) k;
  $$;
  create function public.internal_test_user_ids() returns setof text language sql stable security definer set search_path to '' as $$
    select u.id::text from public.users u where u.role = 'admin' or split_part(lower(u.email), '@', 2) = 'evntlyapp.com';
  $$;
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid(), category text, stage text, do_not_contact boolean default false, email text);
  create table public.vendor_listing_drafts (id uuid primary key default gen_random_uuid(), origin text, data jsonb default '{}'::jsonb, prospect_id uuid,
    link_sent_at timestamptz, claimed_at timestamptz, revoked_at timestamptz, expires_at timestamptz default now() + interval '30 days');
`;
const up = readMigration("migrations/20261212090000_acquisition_funnel_snapshots.sql");
const down = readMigration("rollbacks/20261212090000_acquisition_funnel_snapshots.down.sql");
const fix = readMigration("migrations/20261213090000_coverage_exclude_registered.sql");
const fixDown = readMigration("rollbacks/20261213090000_coverage_exclude_registered.down.sql");

const seed = (A: string, B: string, ADMIN: string) => `
  insert into public.service_providers (id, owner_user_id, name, status, service_type, is_demo) values
    ('sp-live', '${A}', 'Alice DJ', 'approved', 'dj', false),
    ('sp-half', '${B}', 'Bob DJ', 'approved', 'dj', false),
    ('sp-review', '${B}', 'Bob Florals', 'pending_review', 'florist', false),
    ('sp-demo', '${A}', 'Demo DJ', 'approved', 'dj', true),
    ('sp-admin', '${ADMIN}', 'Our test DJ', 'approved', 'dj', false);
  insert into public.portfolio_items (provider_id) select p from unnest(array['sp-live','sp-live','sp-live','sp-half','sp-demo','sp-demo','sp-demo','sp-admin','sp-admin','sp-admin']) p;
  insert into public.vendor_packages (provider_id) values ('sp-live'), ('sp-demo'), ('sp-admin');
  insert into public.vendor_prospects (category, stage, do_not_contact) values
    ('DJ', 'interested', false), ('Wedding florist', 'interested', false), ('Floral styling', 'contacted', false),
    ('dj', 'interested', true), ('Photo booth hire', 'interested', false), ('Celebrant', 'discovered', false);
  insert into public.vendor_listing_drafts (origin, data, link_sent_at, claimed_at) values
    ('assisted', '{"businessName":"Stalled Cakes","serviceType":"cakes_desserts"}', now() - interval '5 days', null),
    ('assisted', '{"businessName":"Fresh Link"}', now() - interval '1 day', null),
    ('assisted', '{"businessName":"Claimed Co"}', now() - interval '9 days', now()),
    ('self', '{"businessName":"Self Draft"}', now() - interval '9 days', null);
`;

it("counts live vendors by category, snapshots them, and lists who to help", { timeout: 60_000 }, async () => {
  const d = await setupDb([prereqs, up]);
  await d.db.exec(seed(d.A, d.B, d.ADMIN));

  const cov = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_category_coverage()"))).rows;
  expect(cov).toHaveLength(11);
  const dj = cov.find((r) => r.category === "dj")!;
  // Demo and admin-owned listings never count; the half-done one is approved_incomplete.
  expect(dj).toMatchObject({ live: 1, approved_incomplete: 1, interested: 1, status: "gap" });
  const florist = cov.find((r) => r.category === "florist")!;
  expect(florist).toMatchObject({ live: 0, in_review: 1, interested: 1, contacted: 1 });
  expect(cov.find((r) => r.category === "celebrant")).toMatchObject({ researched: 1 });
  // Photo booths are not photographers.
  expect(cov.find((r) => r.category === "photographer")).toMatchObject({ interested: 0 });

  // Snapshot is idempotent per Sydney day (the migration already took one).
  await d.db.query("select public.take_acquisition_snapshot()");
  await d.db.query("select public.take_acquisition_snapshot()");
  const snaps = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_acquisition_snapshots(7)"))).rows;
  expect(snaps).toHaveLength(11);
  expect(snaps.find((r) => r.category === "dj")).toMatchObject({ live: 1, approved_incomplete: 1 });

  const rec = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_listing_recovery()"))).rows;
  expect(rec.map((r) => [r.kind, r.business_name])).toEqual([
    ["in_review", "Bob Florals"],
    ["approved_incomplete", "Bob DJ"],
    ["claim_stalled", "Stalled Cakes"],
  ]);
  expect(rec[1]).toMatchObject({ photos: 1, packages: 0, min_photos: 3 });
  expect(rec[2].days_waiting).toBeGreaterThanOrEqual(4);
  // No contact details in the output.
  expect(Object.keys(rec[0])).not.toContain("email");
});

it("is admin + MFA only and the table is closed to clients", { timeout: 60_000 }, async () => {
  const d = await setupDb([prereqs, up]);
  await d.db.exec(seed(d.A, d.B, d.ADMIN));

  for (const fn of ["admin_category_coverage()", "admin_acquisition_snapshots(30)", "admin_listing_recovery()"]) {
    expect((await d.as(d.A, () => d.db.query(`select * from public.${fn}`))).rows).toHaveLength(0);
    expect((await d.as(d.ADMIN, () => d.db.query(`select * from public.${fn}`), { aal: "aal1" })).rows).toHaveLength(0);
    expect(await d.err(d.as("anon", () => d.db.query(`select * from public.${fn}`)))).toMatch(/permission denied/);
  }
  for (const fn of ["take_acquisition_snapshot()", "acquisition_coverage_now()"]) {
    expect(await d.err(d.as(d.ADMIN, () => d.db.query(`select * from public.${fn}`)))).toMatch(/permission denied/);
  }
  expect(await d.err(d.as(d.ADMIN, () => d.db.query("select * from public.acquisition_funnel_snapshots")))).toMatch(/permission denied/);
});

it("rolls back cleanly", { timeout: 60_000 }, async () => {
  const d = await setupDb([prereqs, up, down]);
  const left = await d.db.query(
    "select count(*)::int as n from pg_proc where proname in ('admin_category_coverage','admin_listing_recovery','take_acquisition_snapshot','acquisition_coverage_now')",
  );
  expect(left.rows[0].n).toBe(0);
  expect((await d.db.query("select to_regclass('public.acquisition_funnel_snapshots') as t")).rows[0].t).toBeNull();
});

it("leaves registered and claimed prospects out of the pipeline counts (20261213090000)", { timeout: 60_000 }, async () => {
  const d = await setupDb([prereqs, up, fix]);
  await d.db.exec(`
    insert into public.vendor_prospects (id, category, stage, email) values
      ('00000000-0000-0000-0000-00000000f001', 'Celebrant', 'interested', ' BOB@dj.com.au '),
      ('00000000-0000-0000-0000-00000000f002', 'Celebrant', 'interested', null),
      ('00000000-0000-0000-0000-00000000f003', 'Celebrant', 'interested', ''),
      ('00000000-0000-0000-0000-00000000f004', 'Celebrant', 'contacted', null);
    insert into public.vendor_listing_drafts (origin, prospect_id, link_sent_at, claimed_at) values
      ('assisted', '00000000-0000-0000-0000-00000000f002', now() - interval '2 days', now());
  `);
  const cov = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_category_coverage()"))).rows;
  // f001 has an account (email match, case and spaces ignored), f002 claimed a draft: both out.
  expect(cov.find((r) => r.category === "celebrant")).toMatchObject({ interested: 1, contacted: 1 });

  // Rollback restores the old count.
  await d.db.exec(fixDown);
  const old = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_category_coverage()"))).rows;
  expect(old.find((r) => r.category === "celebrant")).toMatchObject({ interested: 3 });
});

it("covers AV & lighting and maps its prospects (20261215090000)", { timeout: 60_000 }, async () => {
  const av = readMigration("migrations/20261215090000_coverage_av_lighting.sql");
  const avDown = readMigration("rollbacks/20261215090000_coverage_av_lighting.down.sql");
  const d = await setupDb([prereqs, up, fix, av]);
  const map = async (c: string) => (await d.db.query("select public.acquisition_prospect_category($1) as c", [c])).rows[0].c;
  expect(await map("av_lighting")).toBe("av_lighting");
  expect(await map("AV hire")).toBe("av_lighting");
  expect(await map("Audio visual")).toBe("av_lighting");
  expect(await map("Event lighting")).toBe("av_lighting");
  expect(await map("PA hire")).toBe("av_lighting");
  // A DJ who also brings lights is still a DJ; other categories are unchanged.
  expect(await map("DJ & lighting")).toBe("dj");
  expect(await map("Balloon hire")).toBe("decorator");
  expect(await map("Wedding florist")).toBe("florist");
  expect(await map("Photo booth hire")).toBeNull();

  await d.db.exec(`
    insert into public.service_providers (id, owner_user_id, name, status, service_type, is_demo) values
      ('sp-av', '${d.A}', 'Alice AV', 'approved', 'av_lighting', false);
    insert into public.portfolio_items (provider_id) values ('sp-av'), ('sp-av'), ('sp-av');
    insert into public.vendor_packages (provider_id) values ('sp-av');
    insert into public.vendor_prospects (category, stage) values ('AV hire', 'interested'), ('Event lighting', 'contacted');
  `);
  const cov = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_category_coverage()"))).rows;
  expect(cov).toHaveLength(12);
  expect(cov.at(-1)).toMatchObject({ category: "av_lighting", min_target: 1, aim: 2, max_target: 3, live: 1, interested: 1, contacted: 1, status: "thin" });
  await d.db.query("select public.take_acquisition_snapshot()");
  const snaps = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_acquisition_snapshots(7)"))).rows;
  expect(snaps.find((r) => r.category === "av_lighting")).toMatchObject({ live: 1 });

  // Rollback: back to 11 categories, AV prospects unmapped, AV snapshot rows gone.
  await d.db.exec(avDown);
  const old = (await d.as(d.ADMIN, () => d.db.query("select * from public.admin_category_coverage()"))).rows;
  expect(old).toHaveLength(11);
  expect(await map("AV hire")).toBe("decorator");
  expect((await d.db.query("select count(*)::int as n from public.acquisition_funnel_snapshots where category = 'av_lighting'")).rows[0].n).toBe(0);
});
