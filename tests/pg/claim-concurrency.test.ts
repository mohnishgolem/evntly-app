import { spawn, execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigration, SUPABASE_STUB_SQL } from "../sql/supabase-stub";

// Real races on REAL Postgres 17 with SEPARATE connections (PGlite has one).
// Opt-in: EVNTLY_PG_DOCKER=1 npx vitest run tests/pg
// Starts a throwaway local container (no ports published, removed after).
// Never touches staging or production.
//
// Every worker is its own `psql` connection. Workers wait on a shared
// advisory lock held by a "starter" connection, so their statements fire
// at the same moment when it lets go.

const RUN = process.env.EVNTLY_PG_DOCKER === "1";
const NAME = `evntly-claim-race-${process.pid}`;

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
`;

function psql(sql: string): Promise<{ out: string; err: string; code: number }> {
  return new Promise((resolve) => {
    const p = spawn("docker", ["exec", "-i", NAME, "psql", "-U", "postgres", "-qAtX", "-v", "ON_ERROR_STOP=1"]);
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => resolve({ out: out.trim(), err: err.trim(), code: code ?? 1 }));
    p.stdin.end(sql);
  });
}
const one = async (sql: string) => {
  const r = await psql(sql);
  if (r.code !== 0) throw new Error(r.err);
  return r.out;
};

/** Run all statements at once on separate connections, released together. */
async function race(statements: string[]) {
  const starter = psql(`select pg_advisory_lock(4242); select pg_sleep(1.5); select pg_advisory_unlock(4242);`);
  await new Promise((r) => setTimeout(r, 400));
  const runs = statements.map((s) => psql(`select pg_advisory_lock_shared(4242); select pg_advisory_unlock_shared(4242);\n${s}`));
  const results = await Promise.all(runs);
  await starter;
  return results;
}

// Each test has its own users: a claim left open in one test would show up as "other_claim" in the next.
const USERS = Array.from({ length: 70 }, (_, i) => ({ id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`, email: `u${i + 1}@race.test` }));
const ADMIN = "00000000-0000-0000-0000-00000000000a";
let seq = 0;
const tok = () => String(++seq).padStart(64, "0");

async function prepare(name: string, email: string | null = null) {
  const token = tok();
  const id = await one(
    `select public.prepare_assisted_draft('${token}', '{"businessName":"${name}","serviceType":"photographer"}'::jsonb, ${email ? `'${email}'` : "null"},
      ${email ? "'owner_provided'" : "null"}, null, '${ADMIN}', 'IG DM reply: yes please', now(), now() + interval '30 days');`
  );
  return { id, token };
}
const claimSql = (id: string, u: (typeof USERS)[number], token: string, holdMs = 0) =>
  `begin; select status from public.reserve_listing_draft('${id}', '${u.id}', '${u.email}', '${token}', 'K7M2PQ');` +
  (holdMs ? ` select pg_sleep(${holdMs / 1000});` : "") +
  ` commit;`;

describe.skipIf(!RUN)("claims on real Postgres with separate connections", () => {
  beforeAll(async () => {
    execFileSync("docker", ["run", "-d", "--rm", "--name", NAME, "-e", "POSTGRES_PASSWORD=race-only", "postgres:17-alpine"]);
    for (let i = 0; i < 60; i++) {
      try {
        execFileSync("docker", ["exec", NAME, "pg_isready", "-U", "postgres"], { stdio: "ignore" });
        if ((await psql("select 1")).code === 0) break;
      } catch {
        /* starting */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    await one(SUPABASE_STUB_SQL + prereqs);
    await one(readMigration("migrations/20261130090000_vendor_listing_drafts.sql"));
    await one(readMigration("migrations/20261201100000_claim_ownership_verification.sql"));
    await one(
      `insert into auth.users (id, email) values ('${ADMIN}', 'admin@evntlyapp.com'), ${USERS.map((u) => `('${u.id}', '${u.email}')`).join(", ")};`
    );
  }, 120_000);

  afterAll(() => {
    try {
      execFileSync("docker", ["rm", "-f", NAME], { stdio: "ignore" });
    } catch {
      /* already gone */
    }
  });

  it("20 accounts claim one draft at the same moment: exactly one wins", { timeout: 60_000 }, async () => {
    const d = await prepare("Race Studio");
    const results = await race(USERS.slice(0, 20).map((u) => claimSql(d.id, u, d.token)));
    const statuses = results.map((r) => (r.code === 0 ? r.out.split("\n").pop() : `error: ${r.err}`));
    expect(statuses.filter((s) => s === "claimed")).toHaveLength(1);
    expect(statuses.filter((s) => s === "taken")).toHaveLength(19);
    const winner = USERS.slice(0, 20)[statuses.indexOf("claimed")];
    expect(await one(`select claimed_by from public.vendor_listing_drafts where id='${d.id}'`)).toBe(winner.id);
    expect(await one(`select count(*) from public.vendor_listing_draft_events where draft_id='${d.id}' and action='claimed'`)).toBe("1");
  });

  it("10 admins prepare the same business at once: exactly one draft", { timeout: 60_000 }, async () => {
    const results = await race(
      Array.from(
        { length: 10 },
        () =>
          `select public.prepare_assisted_draft('${tok()}', '{"businessName":"Twin Florals","serviceType":"florist"}'::jsonb, null, null, null, '${ADMIN}', 'IG DM reply: yes please', now(), now() + interval '30 days');`
      )
    );
    expect(results.filter((r) => r.code === 0)).toHaveLength(1);
    expect(results.filter((r) => r.code !== 0).every((r) => /duplicate key|already/.test(r.err))).toBe(true);
    expect(await one(`select count(*) from public.vendor_listing_drafts where lower(data->>'businessName')='twin florals'`)).toBe("1");
  });

  it("claim vs revoke, replace and expire at the same moment: never both", { timeout: 120_000 }, async () => {
    const actions = {
      revoke: (id: string) => `update public.vendor_listing_drafts set revoked_at = now() where id='${id}' and claimed_at is null returning 1;`,
      replace: (id: string) => `update public.vendor_listing_drafts set token_hash = '${tok()}' where id='${id}' and claimed_at is null returning 1;`,
      expire: (id: string) =>
        `update public.vendor_listing_drafts set expires_at = now() - interval '1 second' where id='${id}' and claimed_at is null returning 1;`,
    };
    for (const [k, [kind, sql]] of Object.entries(actions).entries()) {
      for (let i = 0; i < 6; i++) {
        const d = await prepare(`${kind} ${i}`);
        // Alternate which side holds its lock longer, to hit both orders.
        const [claim, admin] = await race([claimSql(d.id, USERS[48 + k * 6 + i], d.token, i % 2 ? 150 : 0), (i % 2 ? "" : "select pg_sleep(0.05);") + sql(d.id)]);
        const status = claim.out.split("\n").pop();
        const adminWon = admin.out.split("\n").pop() === "1";
        if (status === "claimed") expect(adminWon, `${kind}: admin change applied to a claimed draft`).toBe(false);
        else expect([adminWon, status], `${kind}: neither applied`).toEqual([true, kind === "replace" ? "replaced" : "closed"]);
      }
    }
  });

  it("listing created vs stale-claim sweeper at the same moment: never an unlinked listing", { timeout: 120_000 }, async () => {
    for (let i = 0; i < 8; i++) {
      const u = USERS[20 + i];
      const d = await prepare(`Sweep ${i}`);
      await one(claimSql(d.id, u, d.token));
      await one(`alter table public.vendor_listing_drafts disable trigger trg_vendor_listing_drafts_guard;
                 update public.vendor_listing_drafts set claimed_at = now() - interval '3 hours' where id='${d.id}';
                 alter table public.vendor_listing_drafts enable trigger trg_vendor_listing_drafts_guard;`);
      const [ins] = await race([
        `insert into public.service_providers (owner_user_id, name, status) values ('${u.id}', 'Sweep ${i}', 'draft');`,
        `select public.release_stale_draft_claims();`,
      ]);
      const listings = await one(`select count(*) from public.service_providers where owner_user_id='${u.id}'`);
      const row = (await one(`select coalesce(claimed_by::text,'') || '|' || coalesce(provider_id,'') from public.vendor_listing_drafts where id='${d.id}'`)).split("|");
      if (listings === "1") {
        expect(row[0], "listing exists but its claim was released").toBe(u.id);
        expect(row[1]).not.toBe("");
      } else {
        expect(ins.err).toMatch(/expired while saving/);
        expect(row).toEqual(["", ""]);
      }
    }
  });

  it("the same account saving twice at once: one claim, resumed, one linked listing", { timeout: 60_000 }, async () => {
    const u = USERS[30];
    const d = await prepare("Double Tap");
    const r = await race([claimSql(d.id, u, d.token), claimSql(d.id, u, d.token)]);
    expect(r.map((x) => x.out.split("\n").pop()).sort()).toEqual(["claimed", "resumed"]);
    await one(`insert into public.service_providers (owner_user_id, name, status) values ('${u.id}', 'Double Tap', 'draft');`);
    expect(await one(`select provider_id is not null from public.vendor_listing_drafts where id='${d.id}'`)).toBe("t");
  });

  it("approve vs verify at the same moment: approval only succeeds after verification", { timeout: 120_000 }, async () => {
    for (let i = 0; i < 6; i++) {
      const u = USERS[36 + i];
      const d = await prepare(`Approve ${i}`);
      await one(claimSql(d.id, u, d.token));
      const sp = await one(`insert into public.service_providers (owner_user_id, name, status) values ('${u.id}', 'Approve ${i}', 'pending_review') returning id;`);
      const [approve] = await race([
        `update public.service_providers set status='approved' where id='${sp}';`,
        `select public.admin_ownership_action('${d.id}', '${ADMIN}', 'code_sent', 'IG thread with @biz', (select ownership_code from public.vendor_listing_drafts where id='${d.id}')); select public.verify_ownership_code('${u.id}', (select ownership_code from public.vendor_listing_drafts where id='${d.id}'));`,
      ]);
      const status = await one(`select status from public.service_providers where id='${sp}'`);
      if (approve.code === 0) {
        // Approval only went through if verification had already committed.
        expect(status).toBe("approved");
        expect(await one(`select ownership_verified_at is not null from public.vendor_listing_drafts where id='${d.id}'`)).toBe("t");
      } else {
        expect(approve.err).toMatch(/proven they own/);
        expect(status).toBe("pending_review");
      }
    }
  });

  it("parallel wrong codes: at most 5 tries are ever counted, then locked (independent review)", { timeout: 120_000 }, async () => {
    const u = USERS[44];
    const d = await prepare("Brute Force");
    await one(claimSql(d.id, u, d.token));
    await one(`select public.admin_ownership_action('${d.id}', '${ADMIN}', 'code_sent', 'IG thread with @biz', (select ownership_code from public.vendor_listing_drafts where id='${d.id}'));`);
    const r = await race(Array.from({ length: 12 }, () => `select public.verify_ownership_code('${u.id}', 'AAAAAA');`));
    const outs = r.map((x) => x.out.split("\n").pop());
    expect(outs.filter((o) => o === "wrong").length).toBe(4);
    expect(outs.filter((o) => o === "locked").length).toBe(8);
    expect(await one(`select ownership_attempts from public.vendor_listing_drafts where id='${d.id}'`)).toBe("5");
    expect(await one(`select count(*) from public.vendor_listing_draft_events where draft_id='${d.id}' and action='code_failed'`)).toBe("5");
    // Even the right code is refused once locked.
    expect(await one(`select public.verify_ownership_code('${u.id}', (select ownership_code from public.vendor_listing_drafts where id='${d.id}'))`)).toBe("locked");
  });
});
