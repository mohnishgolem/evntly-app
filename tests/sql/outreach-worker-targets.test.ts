import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261211090000_outreach_worker_targets: a per-worker target shown to the
// worker and to admins. Offline in PGlite, never against production.
const prereqs = `
  alter table public.service_providers add column service_type text;
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id uuid, provider_id text,
    status text not null default 'started', campaign text, submitted_at timestamptz, created_at timestamptz not null default now());
`;
const workers = readMigration("migrations/20261210090000_outreach_workers.sql");
const up = readMigration("migrations/20261211090000_outreach_worker_targets.sql");
const down = readMigration("rollbacks/20261211090000_outreach_worker_targets.down.sql");

it("stores a target, keeps the link when it changes, and shows it to the worker and admins", { timeout: 60_000 }, async () => {
  const { db, as, err, ADMIN, A, C } = await setupDb([prereqs, workers, up]);

  expect(await err(as(A, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol', 200)")))).toMatch(/Admins only/);
  expect(await err(as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol', 0)")))).toMatch(/target/);

  const first = (await as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol', 200)"))).rows[0];
  expect((await as(C, () => db.query("select * from public.my_outreach_worker()"))).rows).toEqual([{ display_name: "Carol", campaign: first.campaign, target: 200 }]);
  expect((await as(ADMIN, () => db.query("select target from public.admin_outreach_workers()"))).rows).toEqual([{ target: 200 }]);

  // Changing the target keeps the same link; blank means no target.
  const again = (await as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol', 250)"))).rows[0];
  expect(again.campaign).toBe(first.campaign);
  expect((await as(C, () => db.query("select target from public.my_outreach_worker()"))).rows[0].target).toBe(250);
  await as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol')"));
  expect((await as(C, () => db.query("select target from public.my_outreach_worker()"))).rows[0].target).toBeNull();

  // The old two-argument version is gone (no ambiguous overloads).
  expect((await db.query("select count(*)::int as n from pg_proc where proname = 'admin_add_outreach_worker'")).rows[0].n).toBe(1);
});

it("rolls back to the previous functions", { timeout: 60_000 }, async () => {
  const { db, as, err, ADMIN, C } = await setupDb([prereqs, workers, up, down]);
  expect(await err(db.query("select target from public.outreach_workers"))).toMatch(/does not exist/);
  await as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol')"));
  expect(Object.keys((await as(C, () => db.query("select * from public.my_outreach_worker()"))).rows[0])).toEqual(["display_name", "campaign"]);
});
