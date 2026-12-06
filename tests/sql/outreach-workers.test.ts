import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261210090000_outreach_workers: paid outreach workers see only the vendors
// who came through their own link; admins add and switch them off.
// Offline in PGlite, never against production.
const prereqs = `
  alter table public.service_providers add column service_type text;
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id uuid, provider_id text,
    status text not null default 'started', campaign text, submitted_at timestamptz, created_at timestamptz not null default now());
`;
const up = readMigration("migrations/20261210090000_outreach_workers.sql");
const down = readMigration("rollbacks/20261210090000_outreach_workers.down.sql");

const V1 = "00000000-0000-0000-0000-0000000000d1";
const V2 = "00000000-0000-0000-0000-0000000000d2";
const V3 = "00000000-0000-0000-0000-0000000000d3";

it("admins add workers; a worker sees only their own sign-ups, with no contact details", { timeout: 60_000 }, async () => {
  const { db, as, err, ADMIN, A, B, C } = await setupDb([prereqs, up]);

  // Non-admins and anon can't add workers or read the table.
  expect(await err(as(A, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol')")))).toMatch(/Admins only/);
  expect(await err(as("anon", () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol')")))).toMatch(/permission denied/);
  expect(await err(as(C, () => db.query("select * from public.outreach_workers")))).toMatch(/permission denied/);
  // An admin without MFA is not an admin here.
  expect(await err(as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol')"), { aal: "aal1" }))).toMatch(/Admins only/);

  // Unknown email, admin target and blank name are refused.
  expect(await err(as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('nobody@example.com', 'X')")))).toMatch(/No account/);
  expect(await err(as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('admin@evntlyapp.com', 'X')")))).toMatch(/admin already/);
  expect(await err(as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', '  ')")))).toMatch(/name/);

  const added = (await as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker(' Carol@Flowers.com.au ', 'Carol Pangit')"))).rows[0];
  expect(added.user_id).toBe(C);
  expect(added.campaign).toMatch(/^w-carol-[a-z0-9]{6}$/);
  const tag = added.campaign as string;

  // Three vendors through Carol's link, one through someone else's, one withdrawn, and Carol's own test claim.
  await db.exec(`
    insert into auth.users values ('${V1}', 'v1@x.au'), ('${V2}', 'v2@x.au'), ('${V3}', 'v3@x.au');
    insert into public.service_providers (id, owner_user_id, name, service_type) values ('p1', '${V1}', 'Bloom Co', 'florist'), ('p2', '${V2}', 'Vows by Vi', 'celebrant');
    insert into public.beta_applications (user_id, provider_id, status, campaign, submitted_at, created_at) values
      ('${V1}', 'p1', 'approved', '${tag}', now(), now() - interval '2 days'),
      ('${V2}', 'p2', 'needs_changes', '${tag}', now(), now() - interval '1 day'),
      ('${V3}', null, 'started', '${tag}', null, now()),
      ('${A}', null, 'submitted', 'someone-else', now(), now()),
      ('${B}', null, 'withdrawn', '${tag}', null, now()),
      ('${C}', null, 'started', '${tag}', null, now());
  `);

  const me = (await as(C, () => db.query("select * from public.my_outreach_worker()"))).rows;
  expect(me).toEqual([{ display_name: "Carol Pangit", campaign: tag }]);

  const mine = (await as(C, () => db.query("select * from public.my_outreach_signups()"))).rows;
  expect(mine.map((r) => [r.business_name, r.category, r.status])).toEqual([
    [null, null, "Joined"],
    ["Vows by Vi", "celebrant", "Submitted"],
    ["Bloom Co", "florist", "Approved"],
  ]);
  // Only business details: no emails, phones, ids or notes.
  expect(Object.keys(mine[0]).sort()).toEqual(["business_name", "category", "joined_at", "status", "submitted_at"]);

  // Someone who isn't a worker sees nothing.
  expect((await as(A, () => db.query("select * from public.my_outreach_signups()"))).rows).toEqual([]);
  expect((await as(A, () => db.query("select * from public.admin_outreach_workers()"))).rows).toEqual([]);

  const admin = (await as(ADMIN, () => db.query("select * from public.admin_outreach_workers()"))).rows;
  expect(admin).toHaveLength(1);
  expect(admin[0]).toMatchObject({ email: "carol@flowers.com.au", campaign: tag, active: true, joined: 3, submitted: 2, approved: 1 });

  // Switched off: the page empties at once; counts stay for the admin.
  expect(await err(as(C, () => db.query("select public.admin_set_outreach_worker_active($1, false)", [C])))).toMatch(/Admins only/);
  await as(ADMIN, () => db.query("select public.admin_set_outreach_worker_active($1, false)", [C]));
  expect((await as(C, () => db.query("select * from public.my_outreach_worker()"))).rows).toEqual([]);
  expect((await as(C, () => db.query("select * from public.my_outreach_signups()"))).rows).toEqual([]);
  expect((await as(ADMIN, () => db.query("select * from public.admin_outreach_workers()"))).rows[0]).toMatchObject({ active: false, joined: 3 });

  // Added again: back on with the same link.
  const again = (await as(ADMIN, () => db.query("select * from public.admin_add_outreach_worker('carol@flowers.com.au', 'Carol')"))).rows[0];
  expect(again.campaign).toBe(tag);
  expect((await as(C, () => db.query("select * from public.my_outreach_signups()"))).rows).toHaveLength(3);

  const audit = (await db.query("select action from public.admin_audit_log where target_table = 'outreach_workers' order by id")).rows.map((r) => r.action);
  expect(audit).toEqual(["outreach_worker_added", "outreach_worker_deactivated", "outreach_worker_added"]);
});

it("rolls back cleanly", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, up, down]);
  expect(await err(db.query("select * from public.outreach_workers"))).toMatch(/does not exist/);
  expect(await err(db.query("select * from public.my_outreach_signups()"))).toMatch(/does not exist/);
});
