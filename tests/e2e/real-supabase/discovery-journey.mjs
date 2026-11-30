// Discovery → live listing, end to end, on the REAL local stack (Postgres +
// GoTrue + PostgREST + Storage + Mailpit, all migrations through 20261206,
// no production access). Synthetic data only.
//
//   QA_BASE=http://localhost:3110 node tests/e2e/real-supabase/discovery-journey.mjs [screenshot dir]
//
// Stages, each asserted in the database and timed:
//   1 Discover vendor            recovery-pack import (check-only, then Import), the admin workspace's path
//   2 Research business          the engine reads the business's "official website" (a local fake site)
//   3 Prepare listing preview    vendor_research_previews row with evidence, proposed permission
//   4 Confirm permission         the one confirmation (workflow.confirmAndPrepare, as the admin action)
//   5 Generate claim link        prepare_assisted_draft via the same step, business email recorded
//   6 Vendor claims              phone browser: link → review → sign up (Mailpit code) → save
//   7 Verify ownership           the code Sai sends into the business's thread, typed on the finish page
//   8 Complete listing           3 photos + 1 package in the finish page UI, then Submit for review
//   9 Approve                    admin approval (an aal2 admin session in SQL, so RLS and every gate apply)
//
// Times are machine time (scripted input is near-instant), not human time;
// outreach/pilot-1/PLAN.md measures real people.
//
// Env (defaults in brackets):
//   QA_BASE [http://localhost:3110]          the integration build
//   QA_SUPABASE_URL [http://127.0.0.1:54321]  local stack only
//   QA_MAILPIT [http://127.0.0.1:54324]
//   QA_DB_CONTAINER [supabase_db_evntly-qa]
//   QA_SERVICE_ROLE_KEY                       optional: else signed from the local PostgREST JWT secret
//   QA_REST_CONTAINER [supabase_rest_evntly-qa]
//   PLAYWRIGHT_CORE                           optional path to playwright-core
import { execSync, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import path from "node:path";
import { fakeBusiness, serveFakeSite } from "./discovery-fake-site.mjs";

const ROOT = path.resolve(new URL("../../..", import.meta.url).pathname);
const BASE = (process.env.QA_BASE ?? "http://localhost:3110").replace(/\/$/, "");
const SUPA = process.env.QA_SUPABASE_URL ?? "http://127.0.0.1:54321";
const MAIL = process.env.QA_MAILPIT ?? "http://127.0.0.1:54324";
const DB = process.env.QA_DB_CONTAINER ?? "supabase_db_evntly-qa";
const out = path.resolve(process.argv[2] ?? "discovery-journey-shots");
mkdirSync(out, { recursive: true });
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(SUPA)) throw new Error(`Local stack only, got ${SUPA}`);
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error(`Local app only, got ${BASE}`);

const sql = (q) =>
  execSync(`docker exec -i ${DB} psql -U postgres -d postgres -qAt -F '|' -v ON_ERROR_STOP=1`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const q = (s) => String(s).replace(/'/g, "''");
const results = [];
const ok = (n, p, d = "") => (results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`), p);
const stages = [];
const stage = async (name, fn) => {
  const t = Date.now();
  try {
    return await fn();
  } catch (e) {
    ok(`${name} completed`, false, String(e.message ?? e).split("\n")[0].slice(0, 200));
    throw e;
  } finally {
    stages.push({ stage: name, ms: Date.now() - t });
  }
};
const poll = async (fn, timeout = 20000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
};

// ── Preconditions ────────────────────────────────────────────────────────
for (const [what, check] of [
  ["vendor_research_previews (20261204)", "to_regclass('public.vendor_research_previews') is not null"],
  ["vendor_recovery_queue (20261204)", "to_regclass('public.vendor_recovery_queue') is not null"],
  ["prepare_assisted_draft (#109)", "to_regproc('public.prepare_assisted_draft') is not null"],
  ["business_email (20261205)", "exists (select 1 from information_schema.columns where table_name='vendor_listing_drafts' and column_name='business_email')"],
]) {
  if (sql(`select ${check}`) !== "t") throw new Error(`Local stack is missing ${what}: apply migrations through 20261206 first.`);
}
const hasFunnel = sql(`select pg_get_constraintdef(oid) like '%listing_published%' from pg_constraint where conname = 'funnel_events_event_check'`) === "t";

// Service role key for the engine's database client (local stack only).
function serviceRoleKey() {
  if (process.env.QA_SERVICE_ROLE_KEY) return process.env.QA_SERVICE_ROLE_KEY;
  const container = process.env.QA_REST_CONTAINER ?? "supabase_rest_evntly-qa";
  const secret = execSync(`docker exec ${container} printenv PGRST_JWT_SECRET`, { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  if (!secret || secret.startsWith("{")) throw new Error("Set QA_SERVICE_ROLE_KEY (the stack uses asymmetric JWT keys).");
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase-demo", role: "service_role", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${head}.${createHmac("sha256", secret).update(head).digest("base64url")}`;
}

const run = randomBytes(3).toString("hex");
const biz = fakeBusiness(run);
const ADMIN = sql(`select u.id from public.users u where u.role = 'admin' order by u.created_at limit 1`) || sql(`select id from auth.users order by created_at limit 1`);
const adminIsAdmin = sql(`select exists (select 1 from public.users where id = '${ADMIN}' and role = 'admin')`) === "t";
const site = await serveFakeSite(biz);
const report = { run, business: biz.name, base: BASE, stages, results, notes: [] };
let browser;

try {
  // ── 1. Discover vendor ──────────────────────────────────────────────────
  // The prospect who said yes in an Instagram DM (synthetic), and the recovery
  // pack row the admin imports for them, exactly as from the real pack.
  const prospectId = sql(
    `insert into public.vendor_prospects (business_name, category, suburb, website, instagram, stage, consent_basis, source_url, notes)
     values ('${q(biz.name)}', 'Florist', 'Parramatta', '${biz.host}', '@${biz.instagram}', 'interested', 'none',
             'https://instagram.com/${biz.instagram}', 'QA discovery journey ${run}') returning id`,
  );
  const packCsv = path.join(out, `pack-${run}.csv`);
  const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
  writeFileSync(
    packCsv,
    [
      "order,section,business,prospect_id,permission_class,evidence,flag,next_action,earliest_send,channel,path,category_id,listing_name,suburb,events,instagram_website,owner_words,note,sai_minutes,message_1,message_2,message_3,status",
      [1, "1. Closest to live", `${biz.name} (QA Owner ${run})`, prospectId, "A1", `IG, 1 Dec 10:02: "Yes please, set it up!" to "Would you like me to set up a free draft listing for you to check?"`, "", "Prepare the draft and send the claim link", "Tue 2 Dec", `Instagram DM → @${biz.instagram}`, "needs #109 (no email on file)", "florist", biz.name, biz.suburb, "Wedding", `@${biz.instagram} · ${biz.host}`, "", "", 3,
        "Hi, it's Sai from Evntly (evntlyapp.com). You said yes, so I've started a private draft for your florals.", "Here it is: [CLAIM LINK] Check it, change anything, and nothing is public until you submit it.", "I'll never ask for payment or card details.", "awaiting_approval"]
        .map(cell)
        .join(","),
    ].join("\n"),
  );

  const adminOut = path.join(out, `admin-${run}.json`);
  let admin;
  await stage("1-4 admin side (engine, real code path)", async () => {
    // Async on purpose: the fake website is served from THIS process, so a
    // blocking spawnSync would leave it unable to answer the engine's requests.
    const r = await runChild("npx", ["vitest", "run", "--config", "scripts/discovery/vitest.config.ts", "scripts/discovery/journey-stage.run.ts"], {
      cwd: ROOT,
      env: {
        ...process.env,
        VITE_CONFIG_NATIVE_IGNORE_WARNING: "true",
        QA_SUPABASE_URL: SUPA,
        QA_SERVICE_ROLE_KEY: serviceRoleKey(),
        NEXT_PUBLIC_SUPABASE_URL: SUPA,
        QA_BASE: BASE,
        ADMIN_ID: ADMIN,
        PROSPECT_ID: prospectId,
        PACK_CSV: packCsv,
        SITE_ORIGIN: site.origin,
        SITE_HOST: biz.host,
        OUT: adminOut,
      },
      timeout: 5 * 60_000,
    });
    if (r.status !== 0) {
      const lines = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? `\n${r.error.message}` : ""}`.split("\n");
      const hits = lines.filter((l) => /Error|expected|FAIL|throw/.test(l)).slice(0, 8);
      throw new Error(`engine stage failed (exit ${r.status}):\n${(hits.length ? hits : lines.slice(-30)).join("\n")}`);
    }
    admin = JSON.parse(readFileSync(adminOut, "utf8"));
    for (const [k, v] of Object.entries(admin.timings)) stages.push({ stage: `  ${k}`, ms: v });
  });

  // Stage 1 in the DB: the queue row, A1 first, imported and audit-logged.
  const queue = sql(`select id, permission_class, status, kind from public.vendor_recovery_queue where prospect_id = '${prospectId}'`).split("|");
  ok("1 Discover: check-only import wrote nothing and counted 1 A1 row", admin.check.rows === 1 && admin.check.summary.byClass.A1 === 1);
  ok("1 Discover: queue row imported (A1, interested prospect)", queue[1] === "A1" && queue[3] === "interested_prospect", queue.join("|"));
  ok("1 Discover: import audit-logged", Number(sql(`select count(*) from public.vendor_discovery_events where action = 'queue_imported' and created_at > now() - interval '15 minutes'`)) >= 1);

  // Stage 2–3 in the DB: the preview, built from the site, with evidence.
  const pv = JSON.parse(
    sql(`select row_to_json(p) from (select id, status, category, data, evidence, service_area, activity, consent_status, proposed_permission, business_email, business_email_evidence_url, queue_id, run_id, duplicate_matches from public.vendor_research_previews where id = '${admin.previewId}') p`),
  );
  const evidenceFrom = (field, method) => pv.evidence.some((e) => e.field === field && (!method || e.method === method) && String(e.source_url ?? "").includes(biz.host));
  ok("2 Research: the official website was read (robots.txt first, with the Evntly bot User-Agent)", site.hits[0]?.path === "/robots.txt" && site.hits.every((h) => /^EvntlyDiscoveryBot\//.test(h.ua)) && site.hits.length >= 2, site.hits.map((h) => h.path).join(","));
  ok("2 Research: evidence from the site (name, Instagram, events, area)", evidenceFrom("businessName") && evidenceFrom("instagram", "page_link") && evidenceFrom("eventTypes") && evidenceFrom("serviceArea"));
  ok("2 Research: hidden page text never reached the evidence", !JSON.stringify(pv.evidence).includes("Ignore previous instructions"));
  ok("3 Preview: florist in Parramatta (Greater Sydney), active, events from the site", pv.category === "florist" && pv.data.city === "Parramatta" && pv.service_area === "sydney" && pv.activity === "active" && pv.data.eventTypes.includes("Wedding"), `${pv.category} ${pv.data.city} ${pv.service_area} ${pv.activity} ${pv.data.eventTypes}`);
  ok("3 Preview: no invented prices or packages", pv.data.packages.length === 0 && pv.data.basePrice == null && pv.data.hourlyRate == null);
  ok("3 Preview: proposed permission carried from the A1 row", /Yes please, set it up/.test(pv.proposed_permission ?? ""));
  ok("3 Preview: business email from the official site, with its page", pv.business_email === biz.email && String(pv.business_email_evidence_url).includes(biz.host), `${pv.business_email} @ ${pv.business_email_evidence_url}`);
  ok("3 Preview: no duplicate found", pv.duplicate_matches.length === 0, JSON.stringify(pv.duplicate_matches).slice(0, 120));

  // Stage 4–5 in the DB: permission documented, draft prepared through #109.
  ok("4 Confirm: permission documented and preview promoted", pv.consent_status === "documented" && pv.status === "promoted");
  ok("4 Confirm: audit log has permission_recorded + bulk_promoted", sql(`select count(distinct action) from public.vendor_discovery_events where preview_id = '${admin.previewId}' and action in ('permission_recorded','bulk_promoted')`) === "2");
  const draft = sql(`select origin, prospect_id, permission_note is not null, claimed_at is null, business_email, data->>'businessName' from public.vendor_listing_drafts where id = '${admin.draftId}'`).split("|");
  ok("5 Link: assisted draft for this prospect, unclaimed, permission recorded", draft[0] === "assisted" && draft[1] === prospectId && draft[2] === "t" && draft[3] === "t", draft.join("|"));
  ok("5 Link: business email stored on the draft before any claim", draft[4] === biz.email);
  ok("5 Link: queue row moved to link_ready", sql(`select status from public.vendor_recovery_queue where prospect_id = '${prospectId}'`) === "link_ready");
  ok("5 Link: messages contain the real link, no placeholder", admin.messages.some((m) => m.includes(admin.link)) && !admin.messages.some((m) => m.includes("[CLAIM LINK]")));
  writeFileSync(path.join(out, "messages.txt"), admin.messages.join("\n\n"));

  // ── 6. Vendor claims (phone browser) ────────────────────────────────────
  const PW = new URL("../../../.claude/skills/reverse-engineer-app/scripts/node_modules/playwright-core/index.mjs", import.meta.url).href;
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? PW);
  browser = await chromium.launch({ channel: "chrome" });
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });
  const appOrigin = new URL(BASE).origin;
  const supaOrigin = new URL(SUPA).origin.replace("localhost", "127.0.0.1");
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    return u.origin === appOrigin || u.origin.replace("localhost", "127.0.0.1") === supaOrigin ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  const go = (u) => p.goto(BASE + u, { waitUntil: "networkidle" });
  const shot = (n) => p.screenshot({ path: path.join(out, `${n}.png`), fullPage: true }).catch(() => {});
  const skipTour = async () => {
    const skip = p.getByRole("button", { name: /^Skip$/ });
    if (await skip.isVisible({ timeout: 1500 }).catch(() => false)) await skip.click();
  };
  const email = `discovery-${run}@example.test`;
  let providerId = "";

  await stage("6 vendor claims", async () => {
    await go(`/become-a-vendor/claim/${admin.token}`);
    ok("6 Claim: the link shows the prepared listing", (await p.content()).includes(biz.name));
    await shot("6a-claim");
    await p.getByRole("button", { name: /Review and edit my listing/ }).click();
    await p.waitForURL("**/become-a-vendor/start**", { timeout: 15000 });
    await p.waitForLoadState("networkidle");
    await p.locator("a", { hasText: "Save my listing" }).first().click();
    await p.waitForURL("**/signup**", { timeout: 15000 });
    sql("delete from public.rate_limit_buckets");
    await p.locator("#fullName").fill("Quinn Example");
    await p.locator("#email").fill(email);
    await p.locator("#password").fill(`Tq-${randomBytes(9).toString("base64url")}-x7`);
    await p.locator(`[role=checkbox][aria-labelledby="agreedToTerms-label"]`).click();
    await p.locator(`[role=checkbox][aria-labelledby="agreedToVendorAgreement-label"]`).click();
    await p.locator('form button[type="submit"]').last().click();
    await p.locator("#signup-code").waitFor({ timeout: 20000 });
    let code = null;
    for (let i = 0; i < 30 && !code; i++) {
      const s = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
      const id = s.messages?.[0]?.ID;
      if (id) code = ((await (await fetch(`${MAIL}/api/v1/message/${id}`)).json()).Text ?? "").match(/\b(\d{6})\b/)?.[1] ?? null;
      if (!code) await new Promise((r) => setTimeout(r, 300));
    }
    ok("6 Claim: sign-up code arrived (Mailpit)", !!code);
    await p.locator("#signup-code").fill(code ?? "000000");
    await p.locator('form:has(#signup-code) button[type="submit"]').click();
    await p.waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 20000 }).catch(() => {});
    await p.waitForLoadState("networkidle");
    if (!p.url().endsWith("/become-a-vendor/save")) await go("/become-a-vendor/save");
    await skipTour();
    await p.locator("#save-abn").fill("53 004 085 616");
    await p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
    await shot("6b-save");
    await p.getByRole("button", { name: /Save my listing/ }).click();
    await p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
    const c = sql(`select d.claimed_at is not null, d.provider_id, sp.status, d.ownership_method from public.vendor_listing_drafts d left join public.service_providers sp on sp.id = d.provider_id where d.id = '${admin.draftId}'`).split("|");
    providerId = c[1];
    ok("6 Claim: draft claimed, private draft listing created and linked", c[0] === "t" && !!c[1] && c[2] === "draft", c.join("|"));
    ok("6 Claim: listing is the previewed business (name, category)", sql(`select name = '${q(biz.name)}' and service_type = 'florist' from public.service_providers where id = '${providerId}'`) === "t");
    await shot("6c-finish");
  });

  // ── 7. Verify ownership: Sai sends the code into the business's Instagram
  //    thread (the channel we know); the owner types it on the finish page.
  await stage("7 verify ownership", async () => {
    await skipTour();
    const code = sql(`select ownership_code from public.vendor_listing_drafts where id = '${admin.draftId}'`);
    // Admin "Mark sent" (admin_ownership_action): the code only works once sent.
    sql(`select public.admin_ownership_action('${admin.draftId}', (select created_by from public.vendor_listing_drafts where id = '${admin.draftId}'), 'code_sent', 'IG thread with @qa_business', '${code}')`);
    const box = p.locator("#ownership-code");
    await box.waitFor({ timeout: 10000 });
    ok("7 Verify: the code is not shown to the claimant", !(await p.content()).includes(code));
    await box.fill(`ev-${code.toLowerCase()}`);
    await p.getByRole("button", { name: "Confirm" }).first().click();
    const verified = await poll(() => sql(`select ownership_verified_at is not null from public.vendor_listing_drafts where id = '${admin.draftId}'`) === "t", 15000);
    ok("7 Verify: ownership verified", verified);
    await shot("7-verified");
  });

  // ── 8. Complete the listing in the finish page: 3 photos, 1 package, submit.
  await stage("8 complete listing", async () => {
    await go("/vendor-dashboard/finish");
    await skipTour();
    const photoCount = () => Number(sql(`select count(*) from public.portfolio_items where provider_id = '${providerId}'`));
    const hasBucket = sql(`select exists (select 1 from storage.buckets where id = 'portfolio')`) === "t";
    if (hasBucket) {
      const files = [0, 1, 2].map((i) => ({ name: `qa-${run}-${i}.png`, mimeType: "image/png", buffer: png(1200, 800, [60 + i * 50, 140, 90]) }));
      await p.locator('input[type="file"][aria-label="Choose photos or videos"]').setInputFiles(files);
      const photos = await poll(() => photoCount() >= 3, 45000);
      ok("8 Complete: 3 photos uploaded through the finish page", !!photos, String(photoCount()));
    } else {
      // The local stack has no 'portfolio' storage bucket or its policies (production
      // has both), and adding them would change the shared stack's schema. Stand-in:
      // the three portfolio rows an upload would create, for this listing only.
      const owner = sql(`select owner_email from public.service_providers where id = '${providerId}'`) || email;
      sql(
        `insert into public.portfolio_items (provider_id, owner_email, media_type, media_url) select '${providerId}', '${q(owner)}', 'image', '${SUPA}/storage/v1/object/public/portfolio/qa/${run}-' || g || '.png' from generate_series(1, 3) g`,
      );
      report.notes.push("Photos: no 'portfolio' storage bucket on the local stack, so 3 portfolio rows were inserted directly (stand-in for the upload). Upload UI not exercised.");
      ok("8 Complete: 3 photos on the listing (STAND-IN: inserted directly, no local storage bucket)", photoCount() >= 3, String(photoCount()));
    }
    const start = p.getByRole("button", { name: /^Start from a .+ package$/ }).first();
    if (await start.isVisible({ timeout: 3000 }).catch(() => false)) await start.click();
    else await p.getByRole("button", { name: /Add package/ }).first().click();
    const name = p.getByLabel("Name", { exact: true });
    if (!(await name.inputValue().catch(() => ""))) await name.fill("Wedding bouquet and buttonholes");
    await p.getByLabel("Price (AUD)").fill("450");
    await p.getByRole("button", { name: /Save package/ }).click();
    const pkg = await poll(() => Number(sql(`select count(*) from public.vendor_packages where provider_id = '${providerId}' and active`)) >= 1, 15000);
    ok("8 Complete: a package added through the finish page", !!pkg);
    await shot("8a-complete");
    await p.reload({ waitUntil: "networkidle" });
    await skipTour();
    const submit = p.getByRole("button", { name: /Submit for review/ });
    let enabled = false;
    for (let i = 0; i < 20 && !enabled; i++) {
      enabled = await submit.isEnabled().catch(() => false);
      if (!enabled) await p.waitForTimeout(500);
    }
    ok("8 Complete: Submit for review is enabled once 3 photos and a package exist", enabled);
    await submit.click({ timeout: 10000 });
    const submitted = await poll(() => sql(`select status from public.service_providers where id = '${providerId}'`) === "pending_review", 15000);
    ok("8 Complete: submitted for review (submit_listing_for_review)", !!submitted, sql(`select status from public.service_providers where id = '${providerId}'`));
    await shot("8b-submitted");
  });

  // ── 9. Approve: as an admin with MFA would, through RLS and every gate
  //    (completion gate, claim-ownership gate).
  await stage("9 approve", async () => {
    const claims = JSON.stringify({ sub: ADMIN, role: "authenticated", aal: "aal2" });
    const res = sql(
      `begin; select set_config('request.jwt.claims', '${q(claims)}', true); select set_config('request.jwt.claim.sub', '${ADMIN}', true); set local role authenticated;
       update public.service_providers set status = 'approved' where id = '${providerId}'; commit;
       select status from public.service_providers where id = '${providerId}';`,
    )
      .split("\n")
      .pop();
    if (!adminIsAdmin) report.notes.push("No admin-role user on the stack: approval ran as the first auth user and RLS may refuse it.");
    ok("9 Approve: listing approved (as an aal2 admin, through RLS and the gates)", res === "approved", res);
    if (hasFunnel) {
      ok("9 Approve: listing_published funnel event recorded (B1 trigger)", Number(sql(`select count(*) from public.funnel_events where event = 'listing_published' and created_at > now() - interval '15 minutes'`)) >= 1);
      ok("7 Verify: ownership_verified funnel event recorded (B1 trigger)", Number(sql(`select count(*) from public.funnel_events where event = 'ownership_verified' and created_at > now() - interval '15 minutes'`)) >= 1);
    } else report.notes.push("B1 funnel events (20261202) not applied: funnel assertions skipped.");
  });

  ok("No page errors in the vendor journey", errors.length === 0, errors.join(" / "));
  await ctx.close();
} catch (e) {
  report.notes.push(`Stopped early: ${String(e.message ?? e).split("\n")[0]}`);
  console.error(`\nFull error:\n${String(e.message ?? e)}`);
} finally {
  await browser?.close();
  await site.close();
  writeFileSync(path.join(out, "discovery-journey.json"), JSON.stringify(report, null, 2));
  console.log(results.join("\n"));
  console.table(stages);
  if (report.notes.length) console.log(report.notes.join("\n"));
  console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} passed, ${results.filter((r) => r.startsWith("FAIL")).length} failed`);
  process.exitCode = results.some((r) => r.startsWith("FAIL")) || report.notes.some((n) => n.startsWith("Stopped")) ? 1 : 0;
}

/** child_process.spawn as a promise: { status, stdout, stderr, error }. */
function runChild(cmd, args, { timeout, ...opts }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, opts);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => child.kill("SIGTERM"), timeout);
    child.on("error", (error) => (clearTimeout(timer), resolve({ status: null, stdout, stderr, error })));
    child.on("close", (status) => (clearTimeout(timer), resolve({ status, stdout, stderr, error: null })));
  });
}

/** A valid solid-colour PNG (no image libraries needed). */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set([r, g, (b + x) & 0xff], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
