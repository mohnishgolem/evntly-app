import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261214090000_outreach_approval_queue on top of 20261204090000 (queue +
// DNC trigger), offline in PGlite. Never runs against production.
const prereqs = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  alter table public.service_providers add column abn text, add column social_link text, add column owner_email text, add column contact_name text;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, user_id uuid,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text);
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid);
  create table public.vendor_waitlist (id uuid primary key default gen_random_uuid(), email text, email_normalized text generated always as (lower(btrim(email))) stored,
    first_name text, business_name text, instagram text);
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid(), business_name text not null, website text, instagram text,
    email text, email_normalized text generated always as (lower(btrim(email))) stored, do_not_contact boolean not null default false);
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
  create function cron.unschedule(n text) returns boolean language sql as $$ select true $$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const claims = readMigration("migrations/20261201100000_claim_ownership_verification.sql");
const discovery = readMigration("migrations/20261204090000_vendor_discovery.sql");
const up = readMigration("migrations/20261214090000_outreach_approval_queue.sql");
const down = readMigration("rollbacks/20261214090000_outreach_approval_queue.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const draftSql = (name: string, gate = "PASS", prospect = "null", kind = "claim_nudge") =>
  `select public.agent_queue_draft('${kind}', '${name}', 'celebrant', 'ig', array['Hi, just checking my email reached you OK?'],
    'Said yes 3 Dec; link not opened', ${gate === "null" ? "null" : `'${gate}'`}, null, 'morning-brief', ${prospect}) as id`;

async function db() {
  return setupDb([prereqs, drafts, claims, discovery, up]);
}

it("agents can only add drafts as awaiting, once per person, kind and day", { timeout: 60_000 }, async () => {
  const d = await db();
  const id = (await d.db.query(draftSql("The Sydney Celebrant"))).rows[0].id;
  expect(id).toBeTruthy();
  const row = (await d.db.query("select approval, status, gate, kind, drafted_by from public.vendor_recovery_queue where id = $1", [id])).rows[0];
  expect(row).toMatchObject({ approval: "awaiting", status: "open", gate: "PASS", kind: "claim_nudge", drafted_by: "morning-brief" });
  // Same person, kind and day: not drafted twice.
  expect((await d.db.query(draftSql("The Sydney Celebrant"))).rows[0].id).toBeNull();
  // A different kind is a different draft.
  expect((await d.db.query(draftSql("The Sydney Celebrant", "PASS", "null", "reply"))).rows[0].id).toBeTruthy();
  // Audit trail.
  expect((await d.db.query("select count(*)::int n from public.vendor_discovery_events where queue_id = $1", [id])).rows[0].n).toBe(1);
  // App users can't call the agent functions.
  for (const user of [d.ADMIN, d.A]) {
    expect(await d.err(d.as(user, () => d.db.query(draftSql("X Co"))))).toMatch(/permission denied/);
    expect(await d.err(d.as(user, () => d.db.query(`select public.agent_queue_mark_sent('${id}', 'ig')`)))).toMatch(/permission denied/);
  }
});

it("nothing is marked sent without an approval, and FAIL/HELD/DNC can't be approved", { timeout: 60_000 }, async () => {
  const d = await db();
  const ok = (await d.db.query(draftSql("Dream Reflection"))).rows[0].id;
  const fail = (await d.db.query(draftSql("Bad Draft Co", "FAIL"))).rows[0].id;

  // Not approved yet: the session can't record a send, and a direct update is refused.
  expect((await d.db.query(`select public.agent_queue_mark_sent('${ok}', 'ig') as ok`)).rows[0].ok).toBe(false);
  expect(await d.err(d.db.query(`update public.vendor_recovery_queue set message_sent_at = now() where id = '${ok}'`))).toMatch(/send_blocked/);

  // Approval needs the approver, time and exact text.
  expect(await d.err(d.db.query(`update public.vendor_recovery_queue set approval = 'approved' where id = '${ok}'`))).toMatch(/approval_incomplete/);
  const approve = (id: string, kind = "approved") =>
    d.db.query(`update public.vendor_recovery_queue set approval = '${kind}', approved_by = '${ADMIN}', approved_at = now(), approved_messages = messages where id = '${id}'`);
  await approve(ok);
  expect((await d.db.query(`select public.agent_queue_mark_sent('${ok}', 'ig') as ok`)).rows[0].ok).toBe(true);
  expect((await d.db.query(`select status, sent_channel from public.vendor_recovery_queue where id = '${ok}'`)).rows[0]).toMatchObject({ status: "sent", sent_channel: "ig" });
  // Sent once only.
  expect((await d.db.query(`select public.agent_queue_mark_sent('${ok}', 'ig') as ok`)).rows[0].ok).toBe(false);

  // A FAIL draft can't be approved as written...
  expect(await d.err(approve(fail))).toMatch(/approval_blocked/);
  // ...an edited approval clears the gate (the session re-checks before sending).
  await d.db.query(`update public.vendor_recovery_queue set gate = null, approval = 'edited_approved', approved_by = '${ADMIN}', approved_at = now(), approved_messages = array['Hi, fixed text'] where id = '${fail}'`);
  expect((await d.db.query(`select public.agent_queue_mark_sent('${fail}', 'ig') as ok`)).rows[0].ok).toBe(true);

  // Do-not-contact: the existing DNC trigger holds it, and it can't be approved.
  const p = (await d.db.query("insert into public.vendor_prospects (business_name, do_not_contact) values ('Stop Co', true) returning id")).rows[0].id;
  const dnc = (await d.db.query(draftSql("Stop Co", "PASS", `'${p}'`))).rows[0].id;
  expect((await d.db.query(`select status from public.vendor_recovery_queue where id = '${dnc}'`)).rows[0].status).toBe("held");
  expect(await d.err(approve(dnc))).toMatch(/approval_blocked/);

  // Rejecting needs a reason.
  const r = (await d.db.query(draftSql("Maybe Co"))).rows[0].id;
  expect(await d.err(d.db.query(`update public.vendor_recovery_queue set approval = 'rejected' where id = '${r}'`))).toMatch(/approval_incomplete/);
  await d.db.query(`update public.vendor_recovery_queue set approval = 'rejected', reject_reason = 'too pushy' where id = '${r}'`);
});

it("leaves old recovery-pack rows alone and rolls back cleanly", { timeout: 60_000 }, async () => {
  const d = await db();
  // An old row (approval null) can still be tracked by hand, as before.
  await d.db.query(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, business_name)
    values ('name:legacy co', 'interested_prospect', 'B', 10, 'Legacy Co')`);
  await d.db.query("update public.vendor_recovery_queue set message_sent_at = now() where business_name = 'Legacy Co'");
  await d.db.query(draftSql("Agent Co"));

  await d.db.exec(down);
  expect((await d.db.query("select business_name from public.vendor_recovery_queue")).rows.map((r) => r.business_name)).toEqual(["Legacy Co"]);
  expect((await d.db.query("select count(*)::int n from pg_proc where proname in ('agent_queue_draft','agent_queue_mark_sent','vendor_recovery_queue_approval_guard')")).rows[0].n).toBe(0);
  expect(await d.err(d.db.query(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, business_name)
    values ('name:x', 'reply', '-', 1, 'X')`))).toMatch(/kind_check/);
});
