// Claim-link journey on the REAL local stack (Postgres 17 + GoTrue + PostgREST +
// Mailpit, production schema, no production access), PR #109.
//
//   node tests/e2e/real-supabase/claim-journey.mjs <screenshot dir> [base url]
//
// Times open-link → listing saved (finish page) for a prepared draft on:
//   iPhone Safari (real WebKit), Android Chrome, Instagram in-app (iOS WebKit),
//   Facebook in-app (Android Chrome); and checks the failure paths:
//   someone else claims first, replaced link mid-flow, offline during save
//   then retry, an existing account, and that the approval gate holds.
// Scripted input is near-instant, so times are system + page time; the
// screen / field counts are what a person actually goes through.
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const PW = new URL("../../../.claude/skills/reverse-engineer-app/scripts/node_modules/playwright-core/index.mjs", import.meta.url).href;
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_CORE ?? PW);
const out = process.argv[2] ?? "claim-journey-shots";
const BASE = process.argv[3] ?? "http://localhost:3108";
const MAIL = "http://127.0.0.1:54324";
mkdirSync(out, { recursive: true });

// stderr is captured (not printed), so a check can read the database's error message.
const sql = (q) =>
  execSync(`docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -At -F '|' -v ON_ERROR_STOP=1`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const timings = [];
const run = randomBytes(3).toString("hex");

const DEVICES = {
  "iphone-safari": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" },
  "android-chrome": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
  "instagram-ios": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_5; en_AU; en-AU; scale=3.00; 1290x2796)" },
  "facebook-android": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.45.71;]" },
};
// Admin "Mark sent" (admin_ownership_action, as the admin page calls it), by the admin who prepared the draft.
const markSent = (id) =>
  sql(`select public.admin_ownership_action('${id}', (select created_by from public.vendor_listing_drafts where id='${id}'), 'code_sent', 'IG thread with @qa_business', (select ownership_code from public.vendor_listing_drafts where id='${id}'))`);

const browsers = {};
const engineNote = {};
async function device(name) {
  const d = DEVICES[name];
  const key = d.engine === webkit ? "webkit" : "chromium";
  // WEBKIT_PATH: an already-installed WebKit build (e.g. ~/Library/Caches/ms-playwright/webkit-*/pw_run.sh).
  // Without WebKit, WebKit devices fall back to Chrome with the same user agent (reported as such).
  if (!browsers[key]) {
    try {
      browsers[key] = await d.engine.launch(d.engine === chromium ? { channel: "chrome" } : process.env.WEBKIT_PATH ? { executablePath: process.env.WEBKIT_PATH } : {});
    } catch (e) {
      if (d.engine !== webkit) throw e;
      console.warn(`WebKit unavailable (${String(e.message).split("\n")[0]}); using Chrome with the iOS user agent`);
      browsers[key] = browsers.chromium ?? (browsers.chromium = await chromium.launch({ channel: "chrome" }));
      engineNote[name] = "Chrome engine, iOS user agent";
    }
  }
  const ctx = await browsers[key].newContext({ viewport: d.viewport, deviceScaleFactor: 2, isMobile: d.engine === chromium, hasTouch: true, userAgent: d.ua });
  // Only the app and the local Supabase: nothing else is reachable.
  await ctx.route("**/*", (r) => (new RegExp(`^(${BASE.replace(/[.]/g, "\\.")}|http://127\\.0\\.0\\.1:54321)/`).test(r.request().url()) ? r.continue() : r.abort()));
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  return { ctx, p, errors };
}
const go = async (p, path) => {
  try {
    const r = await p.goto(BASE + path, { waitUntil: "networkidle" });
    return r?.status();
  } catch (e) {
    // The app's own redirect to the same page raced us (after sign-up): fine.
    if (!/interrupted by another navigation/.test(String(e.message))) throw e;
    await p.waitForLoadState("networkidle");
    return 200;
  }
};
async function codeFor(email) {
  for (let i = 0; i < 30; i++) {
    const s = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const id = s.messages?.[0]?.ID;
    if (id) {
      const m = await (await fetch(`${MAIL}/api/v1/message/${id}`)).json();
      const code = (m.Text || m.HTML || "").match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}
async function signUp(p, email) {
  // Every test sign-up comes from 127.0.0.1: clear the app's LOCAL rate-limit buckets.
  sql("delete from public.rate_limit_buckets");
  await p.locator("#fullName").fill("Jordan Lee");
  await p.locator("#email").fill(email);
  await p.locator("#password").fill(`Tq-${randomBytes(9).toString("base64url")}-x7`);
  await p.locator(`[role=checkbox][aria-labelledby="agreedToTerms-label"]`).click();
  await p.locator(`[role=checkbox][aria-labelledby="agreedToVendorAgreement-label"]`).click();
  await p.locator('form button[type="submit"]').last().click();
  try {
    await p.locator("#signup-code").waitFor({ timeout: 20000 });
  } catch {
    await p.screenshot({ path: `${out}/error-signup-${email.split("@")[0]}.png`, fullPage: true });
    const alert = await p.locator('[role="alert"]').allInnerTexts().catch(() => []);
    throw new Error(`sign-up stalled at ${p.url()}; alerts: ${alert.join(" / ") || "none"}`);
  }
  const code = await codeFor(email);
  await p.locator("#signup-code").fill(code ?? "000000");
  await p.locator('form:has(#signup-code) button[type="submit"]').click();
  await p.waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 20000 }).catch(() => {});
  await p.waitForLoadState("networkidle");
  return !!code;
}
let tourSkips = 0;
// FRICTION (reported): the 7-step dashboard tour opens over the claim and save
// pages for signed-in vendors without a listing. A person taps Skip; so do we,
// and we count it.
async function skipTour(p) {
  const skip = p.getByRole("button", { name: /^Skip$/ });
  if (await skip.isVisible({ timeout: 1500 }).catch(() => false)) {
    await skip.click();
    tourSkips++;
    await p.waitForTimeout(300);
  }
}
async function fillSave(p) {
  await skipTour(p);
  await p.locator("#save-abn").fill("53 004 085 616");
  await p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
}

const ADMIN = sql(`select id from auth.users order by created_at limit 1`);
/** A prepared draft without an email (owner known by Instagram), as the admin RPC makes it. */
function prepare(name, email = null, website = "") {
  const token = randomBytes(32).toString("base64url");
  const data = JSON.stringify({
    serviceType: "photographer",
    businessName: name,
    city: "Parramatta",
    eventTypes: ["Wedding", "Birthday"],
    pricingModel: "from",
    basePrice: 900,
    instagram: `qa_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
    bio: "Relaxed, documentary-style wedding and party photography across Western Sydney.",
    bioSource: "assisted",
    website,
  }).replace(/'/g, "''");
  const id = sql(
    `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, ${email ? `'${email}'` : "null"}, ${email ? "'owner_provided'" : "null"}, null, '${ADMIN}', 'QA: owner said yes in an Instagram DM', now(), now() + interval '30 days')`
  );
  return { id, token };
}

// ── 1. The journey, timed, on four devices ───────────────────────────────
for (const name of Object.keys(DEVICES)) {
  const biz = `QA Claim ${name} ${run}`;
  const d = prepare(biz);
  const { ctx, p, errors } = await device(name);
  const email = `claim-${name}-${run}@example.test`;
  const marks = {};
  const t0 = Date.now();
  await go(p, `/become-a-vendor/claim/${d.token}`);
  marks.preview = Date.now() - t0;
  ok(`${name}: claim link shows the prepared listing`, (await p.content()).includes(biz));
  const robots = await p.locator('meta[name="robots"]').getAttribute("content").catch(() => null);
  ok(`${name}: claim page is noindex`, /noindex/.test(robots ?? ""), robots ?? "none");
  await p.screenshot({ path: `${out}/${name}-1-claim.png` });
  await p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await p.waitForURL("**/become-a-vendor/start**", { timeout: 15000 });
  await p.waitForLoadState("networkidle");
  await p.screenshot({ path: `${out}/${name}-2-review.png` });
  await p.locator("a", { hasText: "Save my listing" }).first().click();
  await p.waitForURL("**/signup**", { timeout: 15000 });
  await p.screenshot({ path: `${out}/${name}-3-signup.png` });
  const tAuth = Date.now();
  const mailed = await signUp(p, email);
  marks.auth = Date.now() - tAuth;
  ok(`${name}: real email code arrives and verifies`, mailed);
  if (!p.url().endsWith("/become-a-vendor/save")) await go(p, "/become-a-vendor/save");
  ok(`${name}: lands on the save page with the prepared listing`, p.url().endsWith("/become-a-vendor/save"), p.url());
  await p.screenshot({ path: `${out}/${name}-4-save.png` });
  await fillSave(p);
  await p.getByRole("button", { name: /Save my listing/ }).click();
  await p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
  await p.locator("#ownership-code").waitFor({ timeout: 10000 }).catch(() => {});
  marks.total = Date.now() - t0;
  const row = sql(`select d.ownership_method, d.ownership_code, sp.status, d.provider_id = sp.id from public.vendor_listing_drafts d join public.service_providers sp on sp.owner_user_id = d.claimed_by where d.id = '${d.id}'`).split("|");
  ok(`${name}: saved as a private draft listing, linked to the claim`, row[0] === "channel_code" && row[2] === "draft" && row[3] === "t", row.join("|"));
  ok(`${name}: the code is NOT on the vendor's page; a code box is`, !(await p.content()).includes(row[1]) && (await p.locator("#ownership-code").count()) === 1);
  await p.evaluate(() => scrollTo(0, 0));
  await p.screenshot({ path: `${out}/${name}-5-finish-enter-code.png`, fullPage: true });
  // Before the code is marked sent, typing it does nothing (and uses no try).
  await p.locator("#ownership-code").fill(`ev-${row[1].toLowerCase()}`);
  await p.getByRole("button", { name: "Confirm" }).click();
  await p.getByText(/haven't sent your code yet/i).first().waitFor({ timeout: 10000 }).catch(() => {});
  ok(`${name}: a code that hasn't been sent yet is refused without using a try`,
    (await p.getByText(/haven't sent your code yet/i).count()) > 0 && sql(`select ownership_attempts from public.vendor_listing_drafts where id='${d.id}'`) === "0");
  // Sai pastes the prepared message into the business's thread and presses Mark sent; the vendor types the code.
  markSent(d.id);
  const tCode = Date.now();
  await p.locator("#ownership-code").fill(`ev-${row[1].toLowerCase()}`);
  await p.getByRole("button", { name: "Confirm" }).click();
  await p.getByText(/ownership confirmed|Confirmed\./i).first().waitFor({ timeout: 10000 }).catch(() => {});
  marks.code = Date.now() - tCode;
  ok(`${name}: typing the code confirms ownership`, sql(`select ownership_verified_at is not null from public.vendor_listing_drafts where id='${d.id}'`) === "t");
  await p.screenshot({ path: `${out}/${name}-6-confirmed.png` });
  ok(`${name}: no page errors`, errors.length === 0, errors.join(" / "));
  timings.push({ device: name + (engineNote[name] ? ` (${engineNote[name]})` : ""), preview_ms: marks.preview, auth_ms: marks.auth, open_to_saved_ms: marks.total, code_entry_ms: marks.code });
  await ctx.close();
}

// ── 2. Failure paths ─────────────────────────────────────────────────────
// a) Someone else opens and claims first: the owner sees "already claimed"; the
//    claimant's listing can't be approved until ownership is verified.
{
  const d = prepare(`QA Race ${run}`);
  const X = await device("android-chrome");
  await go(X.p, `/become-a-vendor/claim/${d.token}`);
  await X.p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await X.p.waitForURL("**/become-a-vendor/start**");
  await go(X.p, "/signup?role=vendor");
  await signUp(X.p, `claim-intruder-${run}@example.test`);
  if (!X.p.url().endsWith("/become-a-vendor/save")) await go(X.p, "/become-a-vendor/save");
  await fillSave(X.p);
  await X.p.getByRole("button", { name: /Save my listing/ }).click();
  await X.p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
  const sp = sql(`select provider_id from public.vendor_listing_drafts where id='${d.id}'`);
  let gate = "";
  try {
    sql(`update public.service_providers set status='approved' where id='${sp}'`);
  } catch (e) {
    gate = String(e.stderr ?? e.message);
  }
  ok("Unverified claimant's listing can't be approved", /proven they own/.test(gate), gate.slice(0, 80));
  await X.ctx.close();

  const O = await device("iphone-safari");
  await go(O.p, `/become-a-vendor/claim/${d.token}`);
  ok("Owner opening the link after someone else claimed it sees it's no longer available", (await O.p.getByText(/expired/i).count()) > 0);
  await O.p.screenshot({ path: `${out}/fail-a-already-claimed.png` });
  await O.ctx.close();
}

// a2) Wrong codes: 5 tries then locked, even for the right code.
try { // scenario a2
  const d = prepare(`QA Lock ${run}`);
  const L = await device("android-chrome");
  await go(L.p, `/become-a-vendor/claim/${d.token}`);
  await L.p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await L.p.waitForURL("**/become-a-vendor/start**");
  await go(L.p, "/signup?role=vendor");
  await signUp(L.p, `claim-lock-${run}@example.test`);
  if (!L.p.url().endsWith("/become-a-vendor/save")) await go(L.p, "/become-a-vendor/save");
  await fillSave(L.p);
  await L.p.getByRole("button", { name: /Save my listing/ }).click();
  await L.p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
  markSent(d.id);
  for (let i = 0; i < 5; i++) {
    await L.p.locator("#ownership-code").fill("EV-AAAAAA");
    await L.p.getByRole("button", { name: "Confirm" }).click();
    await L.p.waitForTimeout(700);
  }
  ok("Five wrong codes lock the check", (await L.p.getByText(/Too many tries/).count()) > 0 && sql(`select ownership_attempts from public.vendor_listing_drafts where id='${d.id}'`) === "5");
  await L.p.screenshot({ path: `${out}/fail-a2-locked.png` });
  await L.ctx.close();
} catch (e) {
  ok("scenario a2 completed", false, String(e.message).split("\n")[0]);
  for (const ctx of (browsers.chromium?.contexts() ?? [])) for (const pg of ctx.pages()) await pg.screenshot({ path: `${out}/error-a2.png` }).catch(() => {});
}

// b) Link replaced (admin issued a new one) after it was opened: saving refuses.
try { // scenario b
  const d = prepare(`QA Replaced ${run}`);
  const R = await device("iphone-safari");
  await go(R.p, `/become-a-vendor/claim/${d.token}`);
  await R.p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await R.p.waitForURL("**/become-a-vendor/start**");
  await go(R.p, "/signup?role=vendor");
  await signUp(R.p, `claim-replaced-${run}@example.test`);
  sql(`update public.vendor_listing_drafts set token_hash='${createHash("sha256").update(randomBytes(32).toString("base64url")).digest("hex")}' where id='${d.id}'`);
  await go(R.p, "/become-a-vendor/save");
  const blocked = (await R.p.getByText(/couldn.t find your draft/i).count()) > 0 || (await R.p.getByText(/newer link/i).count()) > 0;
  ok("Replaced link stops working mid-flow", blocked && sql(`select claimed_at is null from public.vendor_listing_drafts where id='${d.id}'`) === "t");
  await R.p.screenshot({ path: `${out}/fail-b-replaced.png` });
  await R.ctx.close();
} catch (e) {
  ok("scenario b completed", false, String(e.message).split("\n")[0]);
  for (const ctx of (browsers.chromium?.contexts() ?? [])) for (const pg of ctx.pages()) await pg.screenshot({ path: `${out}/error-b.png` }).catch(() => {});
}

// c) Network drops on Save, then the vendor taps Save again: one listing, linked.
try { // scenario c
  const d = prepare(`QA Offline ${run}`);
  const N = await device("android-chrome");
  const email = `claim-offline-${run}@example.test`;
  await go(N.p, `/become-a-vendor/claim/${d.token}`);
  await N.p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await N.p.waitForURL("**/become-a-vendor/start**");
  await go(N.p, "/signup?role=vendor");
  await signUp(N.p, email);
  if (!N.p.url().endsWith("/become-a-vendor/save")) await go(N.p, "/become-a-vendor/save");
  await fillSave(N.p);
  await N.ctx.setOffline(true);
  await N.p.getByRole("button", { name: /Save my listing/ }).click();
  await N.p.waitForTimeout(1500);
  await N.ctx.setOffline(false);
  await N.p.screenshot({ path: `${out}/fail-c-after-offline.png` });
  const retry = N.p.getByRole("button", { name: /Save my listing/ });
  const canRetry = await retry.isEnabled({ timeout: 3000 }).catch(() => false);
  ok("After a failed save (offline), the form stays with a retry message", (await N.p.getByText(/tap Save again/).count()) > 0);
  ok("After a failed save (offline), Save can be tapped again", canRetry, canRetry ? "" : `button: ${await N.p.locator("form button[type=submit]").last().innerText().catch(() => "missing")}`);
  if (canRetry) await retry.click();
  else {
    await N.p.reload({ waitUntil: "networkidle" });
    await fillSave(N.p);
    await N.p.getByRole("button", { name: /Save my listing/ }).click();
  }
  await N.p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
  const r = sql(`select count(*), bool_and(d.provider_id = sp.id) from public.service_providers sp join public.vendor_listing_drafts d on d.claimed_by = sp.owner_user_id where d.id='${d.id}'`).split("|");
  ok("Offline then retry: exactly one listing, linked to the claim", r[0] === "1" && r[1] === "t" && N.p.url().includes("/vendor-dashboard/finish"), r.join("|"));
  await N.ctx.close();
} catch (e) {
  ok("scenario c completed", false, String(e.message).split("\n")[0]);
  for (const ctx of (browsers.chromium?.contexts() ?? [])) for (const pg of ctx.pages()) await pg.screenshot({ path: `${out}/error-c.png` }).catch(() => {});
}

// d) Existing account with the owner's email: signs in, claims, verified at once (email the owner gave us).
try { // scenario d
  const email = `claim-existing-${run}@example.test`;
  const E = await device("iphone-safari");
  await go(E.p, "/signup?role=vendor");
  await signUp(E.p, email); // an account that already exists before the link
  const d = prepare(`QA Existing ${run}`, email);
  const t0 = Date.now();
  await go(E.p, `/become-a-vendor/claim/${d.token}`);
  await skipTour(E.p);
  await E.p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await E.p.waitForURL("**/become-a-vendor/start**");
  await E.p.locator("a", { hasText: "Save my listing" }).first().click();
  await E.p.waitForURL("**/become-a-vendor/save", { timeout: 15000 }).catch(() => {});
  await fillSave(E.p);
  await E.p.getByRole("button", { name: /Save my listing/ }).click();
  await E.p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
  timings.push({ device: "iphone-safari (existing account, owner email)", open_to_saved_ms: Date.now() - t0 });
  const r = sql(`select ownership_method, ownership_verified_at is not null from public.vendor_listing_drafts where id='${d.id}'`).split("|");
  ok("Existing account with the owner's email: no new account, ownership verified at once", r[0] === "email_match" && r[1] === "t", r.join("|"));
  ok("No code step for an email-matched claim", (await E.p.locator("#ownership-code").count()) === 0);
  await E.p.screenshot({ path: `${out}/existing-account-finish.png`, fullPage: true });
  await E.ctx.close();
} catch (e) {
  ok("scenario d completed", false, String(e.message).split("\n")[0]);
  for (const ctx of (browsers.chromium?.contexts() ?? [])) for (const pg of ctx.pages()) await pg.screenshot({ path: `${out}/error-d.png` }).catch(() => {});
}

// f) Business-domain email verification (migration 20261205, flag CLAIM_BUSINESS_EMAIL_VERIFY=on
//    on the local server only). Skipped automatically when the migration isn't applied.
const hasBusinessEmail = sql(`select to_regproc('public.business_email_trust') is not null`) === "t";
async function claimToFinish(p, token, email) {
  await go(p, `/become-a-vendor/claim/${token}`);
  await skipTour(p);
  await p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await p.waitForURL("**/become-a-vendor/start**");
  await go(p, "/signup?role=vendor");
  await signUp(p, email);
  if (!p.url().endsWith("/become-a-vendor/save")) await go(p, "/become-a-vendor/save");
  await fillSave(p);
  await p.getByRole("button", { name: /Save my listing/ }).click();
  await p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
}
function withBusinessEmail(d, email, evidence) {
  sql(`update public.vendor_listing_drafts set business_email='${email}', business_email_evidence_url='${evidence}' where id='${d.id}'`);
}
if (hasBusinessEmail) {
  const site = `rosalia-${run}.com.au`;
  // f1) Owner signs up with exactly the trusted business email: verified, no code step.
  try {
    const d = prepare(`QA Biz Login ${run}`, null, `https://www.${site}`);
    withBusinessEmail(d, `hello@${site}`, `https://${site}/contact`);
    const F = await device("instagram-ios");
    await claimToFinish(F.p, d.token, `hello@${site}`);
    const r = sql(`select ownership_verified_at is not null, ownership_note from public.vendor_listing_drafts where id='${d.id}'`).split("|");
    ok("Signed up with the trusted business email: verified automatically", r[0] === "t" && /trusted business email/.test(r[1]), r.join("|"));
    ok("…and no code step is shown", (await F.p.locator("#ownership-code").count()) === 0);
    await F.p.screenshot({ path: `${out}/biz-email-1-login-verified.png`, fullPage: true });
    await F.ctx.close();
  } catch (e) {
    ok("scenario f1 completed", false, String(e.message).split("\n")[0]);
  }
  // f2) Another sign-up email: offered "Email a code to h•••@site", verifies with the code.
  try {
    const site2 = `bloom-${run}.com.au`;
    const d = prepare(`QA Biz Code ${run}`, null, `https://${site2}`);
    withBusinessEmail(d, `hello@${site2}`, `https://www.${site2}/about`);
    const G = await device("android-chrome");
    await claimToFinish(G.p, d.token, `claim-bizcode-${run}@example.test`);
    const offer = G.p.getByRole("button", { name: new RegExp(`Email a code to h•••@${site2.replace(/\./g, "\\.")}`) });
    ok("Trusted business email offered on the finish page (masked)", await offer.waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
    await G.p.screenshot({ path: `${out}/biz-email-2-offer.png`, fullPage: true });
    await offer.click();
    await G.p.locator("#business-email-code").waitFor({ timeout: 10000 });
    // No email provider locally: stand in for reading the inbox by setting a known code's hash.
    const known = "246810";
    sql(`update public.vendor_listing_drafts set business_email_challenge_hash='${createHash("sha256").update(known).digest("hex")}' where id='${d.id}'`);
    await G.p.locator("#business-email-code").fill(known);
    await G.p.getByRole("button", { name: "Confirm" }).last().click();
    await G.p.getByText(/Confirmed|ownership confirmed/i).first().waitFor({ timeout: 10000 }).catch(() => {});
    ok("Business email code verifies ownership", sql(`select ownership_verified_at is not null from public.vendor_listing_drafts where id='${d.id}'`) === "t");
    await G.p.screenshot({ path: `${out}/biz-email-3-confirmed.png`, fullPage: true });
    await G.ctx.close();
  } catch (e) {
    ok("scenario f2 completed", false, String(e.message).split("\n")[0]);
  }
  // f3) A Gmail address is never offered (checked by hand instead).
  try {
    const d = prepare(`QA Biz Gmail ${run}`, null, `https://gmailbiz-${run}.com.au`);
    withBusinessEmail(d, `gmailbiz${run}@gmail.com`, `https://gmailbiz-${run}.com.au/contact`);
    const H = await device("facebook-android");
    await claimToFinish(H.p, d.token, `claim-gmail-${run}@example.test`);
    const box = await H.p.locator("#ownership-code").waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
    await H.p.screenshot({ path: `${out}/biz-email-4-gmail-not-offered.png`, fullPage: true });
    ok("Shared-provider business email is never offered (channel code instead)", box && (await H.p.getByText(/Email a code to/).count()) === 0, `code box: ${box}`);
    await H.ctx.close();
  } catch (e) {
    ok("scenario f3 completed", false, String(e.message).split("\n")[0]);
  }
}

// e) Existing self-serve journey unaffected: an ordinary listing can still be approved.
try { // scenario e
  const u = sql(`select id from auth.users where email like 'claim-iphone-safari-${run}%'`);
  // A listing with no PREPARED-draft claim (self-serve claims never block) approves as before.
  // In a rolled-back transaction, marked as a sample so the separate photo gate doesn't apply.
  const other = sql(`select id from public.service_providers sp where not exists (select 1 from public.vendor_listing_drafts d where d.origin='assisted' and (d.provider_id = sp.id or d.claimed_by = sp.owner_user_id)) limit 1`);
  // A freshly rebuilt database may have no self-serve listing yet: make one (QA sample).
  const selfServe = other || sql(`insert into public.service_providers (owner_user_id, name, status, is_demo, service_type) values ('${ADMIN}', 'QA Self Serve ${run}', 'draft', true, 'photographer') returning id`).split("\n")[0];
  const after = sql(`begin; update public.service_providers set is_demo=true, status='pending_review' where id='${selfServe}'; update public.service_providers set status='approved' where id='${selfServe}'; select status from public.service_providers where id='${selfServe}'; rollback;`)
    .split("\n")
    .filter((l) => l && !/^(BEGIN|ROLLBACK|UPDATE)/.test(l))
    .pop();
  ok("Listings with no prepared-draft claim approve as before", !!selfServe && after === "approved", `${selfServe} → ${after}`);
  ok("Audit log recorded the journey", Number(sql(`select count(*) from public.vendor_listing_draft_events e join public.vendor_listing_drafts d on d.id = e.draft_id where d.claimed_by = '${u}'`)) >= 3);
} catch (e) {
  ok("scenario e completed", false, String(e.message).split("\n")[0]);
  for (const ctx of (browsers.chromium?.contexts() ?? [])) for (const pg of ctx.pages()) await pg.screenshot({ path: `${out}/error-e.png` }).catch(() => {});
}

for (const b of Object.values(browsers)) await b.close();
writeFileSync(`${out}/timings.json`, JSON.stringify(timings, null, 2));
console.log(results.join("\n"));
console.log("\nTimings (ms):");
console.table(timings);
console.log(`Tour sheet had to be skipped ${tourSkips} times`);
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} passed, ${results.filter((r) => r.startsWith("FAIL")).length} failed`);
