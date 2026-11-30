import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readMigration, setupDb } from "./supabase-stub";

// 20261204090000_vendor_discovery, offline in PGlite on top of stand-ins for
// the prospect and draft tables. Never runs against production.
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
const up = readMigration("migrations/20261204090000_vendor_discovery.sql");
const down = readMigration("rollbacks/20261204090000_vendor_discovery.down.sql");
const businessEmail = readMigration("migrations/20261205090000_business_email_verification.sql");
const pilotReport = readFileSync(path.resolve(import.meta.dirname, "../../scripts/discovery/pilot-report.sql"), "utf8");
const businessEmailDown = readMigration("rollbacks/20261205090000_business_email_verification.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const A = "00000000-0000-0000-0000-0000000000a1";

const preview = (name: string, extra: Record<string, string> = {}) => {
  const cols = ["source", "business_name", ...Object.keys(extra)];
  const vals = ["'website'", `'${name.replace(/'/g, "''")}'`, ...Object.values(extra)];
  return `insert into public.vendor_research_previews (${cols.join(", ")}) values (${vals.join(", ")}) returning id`;
};

it("keeps previews service-role only, with database duplicate protection on every identity", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, claims, up]);

  // Normalisers match the app's (src/lib/acquisition/discovery/normalize.ts).
  const n = (await db.query(`select public.discovery_norm_name('The Petal & Stem Co. Pty Ltd') a, public.discovery_norm_domain('https://WWW.PetalStem.com.au/about?x') b,
    public.normalize_instagram('https://instagram.com/Petal.Stem/') c, public.normalize_instagram('not a handle!') d`)).rows[0];
  expect(n).toEqual({ a: "petal and stem", b: "petalstem.com.au", c: "petal.stem", d: null });

  await db.exec(preview("Petal & Stem", { website: "'https://petalstem.com.au'", instagram: "'@petal.stem'", abn: "'51824753556'" }));

  // Nobody but the service role can read or write.
  for (const sql of ["select * from public.vendor_research_previews", "select * from public.vendor_discovery_runs", "select * from public.vendor_discovery_events"]) {
    expect(await as(ADMIN, () => err(db.query(sql)))).toMatch(/permission denied/);
    expect(await as("anon", () => err(db.query(sql)))).toMatch(/permission denied/);
  }
  expect(await as(ADMIN, () => err(db.query("select * from public.discovery_find_duplicates('x')")))).toMatch(/permission denied/);

  // The same business can't get a second live preview by any identity.
  expect(await err(db.exec(preview("PETAL AND STEM pty ltd")))).toMatch(/vendor_research_previews_name_uq/);
  expect(await err(db.exec(preview("Other name", { website: "'http://www.petalstem.com.au/contact'" })))).toMatch(/domain_uq/);
  expect(await err(db.exec(preview("Other name 2", { instagram: "'instagram.com/Petal.Stem'" })))).toMatch(/instagram_uq/);
  expect(await err(db.exec(preview("Other name 2b", { instagram: "'https://m.instagram.com/petal.stem?igsh=1'" })))).toMatch(/instagram_uq/);
  expect(await err(db.exec(preview("Other name 3", { abn: "'51824753556'" })))).toMatch(/abn_uq/);
  expect(await err(db.exec(preview("Bad ABN", { abn: "'1234'" })))).toMatch(/check/);
  expect(await err(db.exec(preview("Bad category", { category: "'Florist!'" })))).toMatch(/check/);

  // A rejected preview steps aside so the business can be found again.
  await db.exec(`update public.vendor_research_previews set status = 'rejected' where business_name = 'Petal & Stem'`);
  await db.exec(preview("Petal & Stem", { website: "'petalstem.com.au'" }));
});

it("finds duplicates across prospects, previews, listings, drafts, waitlist and accounts", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, claims, up]);
  await db.exec(`update auth.users set raw_user_meta_data = '{"full_name":"Jess Nguyen"}' where id = '${A}'`);
  await db.exec(`insert into public.vendor_prospects (business_name, website, instagram, email) values ('Bloom Room', 'bloomroom.com.au', '@bloomroom', 'hi@bloomroom.com.au')`);
  await db.exec(`insert into public.service_providers (owner_user_id, name, abn, social_link, contact_name) values ('${A}', 'Glow Makeup Studio', '51824753556', 'https://instagram.com/glowmakeup', 'Jess Nguyen')`);
  await db.exec(`insert into public.service_providers (name, is_demo) values ('Sample Florist', true)`);
  await db.exec(`insert into public.vendor_waitlist (email, business_name, instagram) values ('cake@sweet.com.au', 'Sweet Layers', 'sweetlayers')`);
  await db.exec(`insert into public.vendor_listing_drafts (token_hash, data) values ('${"9".repeat(64)}', '{"businessName":"Vow & Verse Celebrancy","instagram":"@vowverse"}')`);

  const dupes = async (args: string) =>
    (await db.query(`select kind, matched_on, strength from public.discovery_find_duplicates(${args}) order by 1, 2`)).rows;

  expect(await dupes(`'The Bloom Room', 'https://www.bloomroom.com.au/'`)).toEqual([
    { kind: "prospect", matched_on: "business_name", strength: "name" },
    { kind: "prospect", matched_on: "website_domain", strength: "identity" },
  ]);
  expect(await dupes(`'Different', null, null, '51 824 753 556'`)).toEqual([{ kind: "listing", matched_on: "abn", strength: "identity" }]);
  expect(await dupes(`'Different', null, 'glowmakeup'`)).toEqual([{ kind: "listing", matched_on: "website_or_instagram", strength: "identity" }]);
  expect(await dupes(`'Different', null, null, null, null, 'jess nguyen'`)).toEqual([
    { kind: "account", matched_on: "person_name", strength: "person" },
    { kind: "listing", matched_on: "person_name", strength: "person" },
  ]);
  expect(await dupes(`'Sample Florist'`)).toEqual([]); // demo listings don't count
  // An account whose email is on the business's own domain.
  await db.exec(`update auth.users set email = 'bookings@petalhm.com' where id = '${A}'; update public.users set email = 'bookings@petalhm.com' where id = '${A}'`);
  expect(await dupes(`'Some Other Name', 'https://petalhm.com'`)).toEqual([{ kind: "account", matched_on: "email_domain", strength: "identity" }]);
  expect(await dupes(`'Sweet Layers Cakes', null, '@SweetLayers', null, 'CAKE@sweet.com.au'`)).toEqual([
    { kind: "waitlist", matched_on: "email", strength: "identity" },
    { kind: "waitlist", matched_on: "instagram", strength: "identity" },
  ]);
  expect(await dupes(`'Vow and Verse Celebrancy'`)).toEqual([{ kind: "draft", matched_on: "business_name", strength: "name" }]);
});

it("promotes only approved previews with documented permission, never do-not-contact, and caps the day", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, claims, up]);
  const id = (await db.query(preview("Lumen Celebrant"))).rows[0].id;

  // Not straight from review, not without permission.
  expect(await err(db.exec(`update public.vendor_research_previews set status = 'promoted', promoted_at = now() where id = '${id}'`))).toMatch(
    /promotion_gate|Approve the preview/
  );
  await db.exec(`update public.vendor_research_previews set status = 'approved' where id = '${id}'`);
  expect(await err(db.exec(`update public.vendor_research_previews set status = 'promoted', promoted_at = now() where id = '${id}'`))).toMatch(/promotion_gate/);
  expect(await err(db.exec(`update public.vendor_research_previews set consent_status = 'documented' where id = '${id}'`))).toMatch(/permission_documented/);
  expect(await err(db.exec(`update public.vendor_research_previews set consent_status = 'documented', permission_evidence = 'yes', permission_at = current_date where id = '${id}'`))).toMatch(
    /check/
  );
  await db.exec(`update public.vendor_research_previews set consent_status = 'documented', permission_evidence = 'IG DM 29 Nov: yes, please prepare it', permission_at = current_date where id = '${id}'`);
  const draft = (await db.query(`insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at)
    values ('${"a".repeat(64)}', 'assisted', '${ADMIN}', 'IG DM 29 Nov: yes, please prepare it', now()) returning id`)).rows[0].id;
  await db.exec(`update public.vendor_research_previews set status = 'promoted', promoted_at = now(), promoted_draft_id = '${draft}' where id = '${id}'`);
  // Frozen once promoted.
  expect(await err(db.exec(`update public.vendor_research_previews set data = '{"bio":"x"}' where id = '${id}'`))).toMatch(/promoted/);
  await db.exec(`update public.vendor_research_previews set preview_viewed_at = now() where id = '${id}'`);
  // Can't be inserted already promoted.
  expect(await err(db.exec(preview("Sneaky", { status: "'promoted'", consent_status: "'documented'", permission_evidence: "'said yes on the phone'", permission_at: "current_date", promoted_at: "now()" })))).toMatch(
    /after review/
  );

  // A do-not-contact prospect's preview is do-not-contact whatever the engine says.
  const p = (await db.query(`insert into public.vendor_prospects (business_name, do_not_contact) values ('Said No Florals', true) returning id`)).rows[0].id;
  const q = (await db.query(preview("Said No Florals", { prospect_id: `'${p}'`, consent_status: "'documented'", permission_evidence: "'claims to have permission'", permission_at: "current_date" }))).rows[0].id;
  expect((await db.query(`select consent_status, permission_evidence from public.vendor_research_previews where id = '${q}'`)).rows[0]).toEqual({
    consent_status: "do_not_contact",
    permission_evidence: null,
  });
  await db.exec(`update public.vendor_research_previews set status = 'approved' where id = '${q}'`);
  expect(await err(db.exec(`update public.vendor_research_previews set status = 'promoted', promoted_at = now() where id = '${q}'`))).toMatch(/promotion_gate|Do-not-contact/);

  // Runs can't record spend above their cap; the day is capped at 100 previews.
  expect(await err(db.exec(`insert into public.vendor_discovery_runs (business_limit, spend_cap_cents, cost_cents) values (10, 50, 51)`))).toMatch(/within_cap/);
  expect(await err(db.exec(`insert into public.vendor_discovery_runs (business_limit) values (500)`))).toMatch(/check/);
  await db.exec(`insert into public.vendor_research_previews (source, business_name) select 'csv_import', 'Bulk ' || g from generate_series(1, 98) g`);
  expect(await err(db.exec(preview("One too many")))).toMatch(/Daily discovery limit/);
});

it("keeps one recovery-queue row per person, service-role only, and holds do-not-contact", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, claims, up]);
  const p = (await db.query(`insert into public.vendor_prospects (business_name) values ('Glow Bridal') returning id`)).rows[0].id;
  const q = (await db.query(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, prospect_id, business_name, category, event_types, owner_email, owner_email_source, messages)
    values ('prospect:${p}', 'interested_prospect', 'A1', 1, '${p}', 'Glow Bridal', 'makeup_artist', '{Wedding}', 'info@glow.example', 'published', '{"Hi","Here it is: [CLAIM LINK]"}') returning id, status`)).rows[0];
  expect(q.status).toBe("open");
  expect(await err(db.exec(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, business_name) values ('prospect:${p}', 'interested_prospect', 'B', 2, 'Glow again')`))).toMatch(/unique|duplicate/);
  expect(await err(db.exec(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, business_name) values ('whatever', 'interested_prospect', 'B', 2, 'x')`))).toMatch(/check/);
  expect(await err(db.exec(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, business_name) values ('name:x', 'interested_prospect', 'Z', 2, 'x')`))).toMatch(/check/);
  expect(await as(ADMIN, () => err(db.query("select * from public.vendor_recovery_queue")))).toMatch(/permission denied/);
  expect(await as("anon", () => err(db.query("select * from public.vendor_recovery_queue")))).toMatch(/permission denied/);

  // A preview can carry PROPOSED permission without being promotable.
  const pv = (await db.query(preview("Glow Bridal", { prospect_id: `'${p}'`, queue_id: `'${q.id}'`, proposed_permission: `'IG 25 Nov: yes, would love that'`, owner_email: `'info@glow.example'`, owner_email_source: `'published'` }))).rows[0].id;
  await db.exec(`update public.vendor_research_previews set status = 'approved' where id = '${pv}'`);
  expect(await err(db.exec(`update public.vendor_research_previews set status = 'promoted', promoted_at = now() where id = '${pv}'`))).toMatch(/promotion_gate/);
  expect(await err(db.exec(`update public.vendor_research_previews set owner_email_source = 'guessed' where id = '${pv}'`))).toMatch(/check/);
  // A business email for verification always comes with the page it's published on.
  expect(await err(db.exec(`update public.vendor_research_previews set business_email = 'hi@glow.example' where id = '${pv}'`))).toMatch(/business_email_evidence/);
  expect(await err(db.exec(`update public.vendor_research_previews set business_email = 'hi@glow.example', business_email_evidence_url = 'ftp://x' where id = '${pv}'`))).toMatch(/check/);
  await db.exec(`update public.vendor_research_previews set business_email = 'hi@glow.example', business_email_evidence_url = 'https://glow.example/contact' where id = '${pv}'`);

  // They ask not to be contacted: the queue row is held and the proposal cleared.
  await db.exec(`update public.vendor_prospects set do_not_contact = true where id = '${p}'`);
  await db.exec(`update public.vendor_recovery_queue set next_action = 'x' where id = '${q.id}'`);
  await db.exec(`update public.vendor_research_previews set consent_status = 'none' where id = '${pv}'`);
  expect((await db.query(`select status, flag from public.vendor_recovery_queue where id = '${q.id}'`)).rows[0]).toMatchObject({ status: "held", flag: expect.stringMatching(/^Do not contact/) });
  expect((await db.query(`select consent_status, proposed_permission from public.vendor_research_previews where id = '${pv}'`)).rows[0]).toEqual({ consent_status: "do_not_contact", proposed_permission: null });
  // Pilot tracking: one follow-up, at least 7 days after the message; stop stage from a fixed list.
  const q2 = (await db.query(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, business_name, pilot, message_sent_at)
    values ('name:pilot one', 'interested_prospect', 'A2', 5, 'Pilot One', 'pilot-1', now() - interval '3 days') returning id`)).rows[0].id;
  expect(await err(db.exec(`update public.vendor_recovery_queue set follow_up_sent_at = now() where id = '${q2}'`))).toMatch(/one_follow_up/);
  await db.exec(`update public.vendor_recovery_queue set message_sent_at = now() - interval '8 days', follow_up_sent_at = now() where id = '${q2}'`);
  expect(await err(db.exec(`update public.vendor_recovery_queue set stop_stage = 'bored' where id = '${q2}'`))).toMatch(/check/);
  await db.exec(`update public.vendor_recovery_queue set stop_stage = 'opened_not_claimed', stop_reason = 'Wanted to ask my partner first', stop_asked_at = now(), sai_minutes_spent = 6 where id = '${q2}'`);
  // Audit rows can point at a queue row.
  await db.exec(`insert into public.vendor_discovery_events (queue_id, action) values ('${q.id}', 'queue_imported')`);
});

it("rolls back cleanly and leaves prospects, drafts and listings alone", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, claims, up]);
  await db.exec(`insert into public.vendor_prospects (business_name) values ('Keep Me')`);
  await db.exec(preview("Gone"));
  await db.exec(down);
  expect(await err(db.query("select * from public.vendor_research_previews"))).toMatch(/does not exist/);
  expect(await err(db.query("select * from public.vendor_recovery_queue"))).toMatch(/does not exist/);
  expect(await err(db.query("select public.discovery_norm_name('x')"))).toMatch(/does not exist/);
  // The shared Instagram normaliser from the claim migration stays.
  expect((await db.query("select public.normalize_instagram('@Keep.Me') h")).rows[0].h).toBe("keep.me");
  expect((await db.query("select count(*)::int n from public.vendor_prospects")).rows[0].n).toBe(1);
  await db.exec(up);
});

it("is independent of 20261205 (business-email verification): either order, either rollback", { timeout: 90_000 }, async () => {
  for (const order of [[up, businessEmail], [businessEmail, up]]) {
    const { db } = await setupDb([prereqs, drafts, claims, ...order]);
    await db.exec(preview("Order check", { business_email: "'hi@order.example'", business_email_evidence_url: "'https://order.example/contact'" }));
    expect((await db.query("select count(*)::int n from information_schema.columns where table_name = 'vendor_listing_drafts' and column_name = 'business_email'")).rows[0].n).toBe(1);
  }
  // Rolling back either one leaves the other working.
  let { db } = await setupDb([prereqs, drafts, claims, up, businessEmail]);
  await db.exec(down);
  await db.exec(`update public.vendor_listing_drafts set business_email = null where false`);
  ({ db } = await setupDb([prereqs, drafts, claims, up, businessEmail]));
  await db.exec(businessEmailDown);
  await db.exec(preview("Still works"));
});

it("pilot report: read-only, one row per pilot business with stage, elapsed and active-time estimate", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, claims, up]);
  await db.exec(`alter table auth.users add column created_at timestamptz default now();
    alter table public.portfolio_items add column created_at timestamptz default now();
    alter table public.vendor_packages add column created_at timestamptz default now();`);
  expect(pilotReport).not.toMatch(/\b(insert|update|delete|alter|drop|create|truncate|grant)\b/i);
  const p1 = (await db.query(`insert into public.vendor_prospects (business_name) values ('Pilot Live') returning id`)).rows[0].id;
  const p2 = (await db.query(`insert into public.vendor_prospects (business_name) values ('Pilot Stuck') returning id`)).rows[0].id;
  await db.exec(`insert into public.vendor_recovery_queue (dedupe_key, kind, permission_class, priority, prospect_id, business_name, pilot, message_sent_at, sai_minutes_spent)
    values ('prospect:${p1}', 'interested_prospect', 'A1', 1, '${p1}', 'Pilot Live', 'pilot-1', '2026-12-02 09:00+11', 5),
           ('prospect:${p2}', 'interested_prospect', 'A2', 2, '${p2}', 'Pilot Stuck', 'pilot-1', '2026-12-02 09:00+11', 3),
           ('name:not in pilot', 'interested_prospect', 'B', 3, null, 'Not In Pilot', null, null, null)`);
  await db.exec(`update public.vendor_recovery_queue set stop_stage = 'opened_not_claimed', stop_reason = 'Busy with weddings' where prospect_id = '${p2}'`);
  const sp = (await db.query(`insert into public.service_providers (owner_user_id, name, status) values ('${A}', 'Pilot Live', 'approved') returning id`)).rows[0].id;
  await db.exec(`update auth.users set created_at = '2026-12-02 18:02+11' where id = '${A}'`);
  // Live: opened 18:00, account 18:02, saved 18:05, verified 18:20, photos 18:25–18:30, package next morning 08:00, submitted 08:05, approved 12:00.
  await db.exec(`insert into public.vendor_listing_drafts (token_hash, origin, created_by, permission_note, permission_at, prospect_id, created_at, link_sent_at, claim_opened_at, claimed_at, claimed_by, provider_id, ownership_method, ownership_code, ownership_verified_at)
    values ('${"1".repeat(64)}', 'assisted', '${ADMIN}', 'IG: yes please set it up', now(), '${p1}', '2026-12-02 09:00+11', '2026-12-02 09:01+11', '2026-12-02 18:00+11', '2026-12-02 18:05+11', '${A}', '${sp}', 'channel_code', 'K7M2PQ', '2026-12-02 18:20+11'),
           ('${"2".repeat(64)}', 'assisted', '${ADMIN}', 'IG: yes please set it up', now(), '${p2}', '2026-12-02 09:00+11', '2026-12-02 09:01+11', '2026-12-03 10:00+11', null, null, null, null, null, null)`);
  await db.exec(`insert into public.portfolio_items (provider_id, created_at) values ('${sp}', '2026-12-02 18:25+11'), ('${sp}', '2026-12-02 18:28+11'), ('${sp}', '2026-12-02 18:30+11');
    insert into public.vendor_packages (provider_id, created_at) values ('${sp}', '2026-12-03 08:00+11');
    insert into public.admin_audit_log (action, target_table, target_id, new_value, created_at) values
      ('listing_status', 'service_providers', '${sp}', '{"status":"pending_review"}', '2026-12-03 08:05+11'),
      ('listing_status', 'service_providers', '${sp}', '{"status":"approved"}', '2026-12-03 12:00+11');`);
  const results = await db.exec(pilotReport);
  const rows = results[0].rows as Record<string, unknown>[];
  expect(rows.map((r) => r.business_name)).toEqual(["Pilot Live", "Pilot Stuck"]);
  expect(rows[0]).toMatchObject({ stage: "9 live", photos: 3, packages: 1, ownership_method: "channel_code", sai_min: 5 });
  // Two sessions: 18:00–18:30 (30 + 2 min) and 08:00–08:05 next morning (5 + 2 min).
  expect(rows[0]).toMatchObject({ vendor_sessions: 2, vendor_active_min_est: 39 });
  expect(Number(rows[0].h_send_to_live)).toBeCloseTo(26.98, 1);
  expect(rows[1]).toMatchObject({ stage: "4 opened, not saved", stopped_at_recorded: "opened_not_claimed", what_stopped_them: "Busy with weddings", photos: 0 });
  const totals = results[1].rows[0] as Record<string, unknown>;
  expect(totals).toMatchObject({ in_pilot: 2, messaged: 2, links_prepared: 2, opened: 2, saved: 1, verified: 1, live: 1 });
  expect(Number(totals.claim_conversion_pct)).toBe(50);
});
