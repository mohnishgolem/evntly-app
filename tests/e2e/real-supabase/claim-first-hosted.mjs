// Claim-first on HOSTED STAGING (evntly-staging + a Vercel preview with
// CLAIM_FIRST=on). Synthetic vendors only. Staging's mailer can't deliver to
// synthetic addresses, so the emailed-code step is covered by the local suite
// (claim-first-journey.mjs, real mail) and the real-phone checks; here the
// owner signs in with an admin-generated link (the same /auth/confirm page the
// email button opens) and everything else runs on the real deployment.
//   node tests/e2e/real-supabase/claim-first-hosted.mjs <shots dir> <preview URL>
//   env: PLAYWRIGHT_CORE, AXE (axe.min.js), QA_DB_URL, QA_SERVICE_ROLE_KEY, VERCEL_BYPASS_SECRET
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_CORE);
const out = process.argv[2] ?? "claim-first-hosted";
const BASE = process.argv[3];
const API = "https://ksrsjavkfulhznjhexqj.supabase.co";
const KEY = process.env.QA_SERVICE_ROLE_KEY;
const BYPASS = process.env.VERCEL_BYPASS_SECRET;
const AXE = process.env.AXE ? readFileSync(process.env.AXE, "utf8") : null;
const PHOTO = process.env.PHOTO; // a synthetic JPEG
const OFF_BASE = process.env.OFF_BASE; // optional: a CLAIM_FIRST=off preview on the same staging database
if (!BASE || !process.env.QA_DB_URL?.includes("postgres.ksrsjavkfulhznjhexqj:")) throw new Error("staging only");
mkdirSync(out, { recursive: true });

const sql = (q) =>
  execSync(`docker exec -i -e QA_DB_URL supabase_db_evntly-qa sh -c 'psql "$QA_DB_URL" -qAt -F "|" -v ON_ERROR_STOP=1'`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const notes = [];
const run = randomBytes(3).toString("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const h = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

const DEVICES = {
  "iphone-safari": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" },
  "instagram-ios": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_5; en_AU; en-AU; scale=3.00; 1290x2796)" },
  "android-chrome": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
  "facebook-android": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.45.71;]" },
};
const browsers = {};
let bypassCookie;
async function vercelCookie() {
  if (bypassCookie || !BYPASS) return bypassCookie;
  const r = await fetch(BASE + "/robots.txt", { redirect: "manual", headers: { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } });
  const m = (r.headers.get("set-cookie") ?? "").match(/_vercel_jwt=([^;]+)/);
  return (bypassCookie = m ? { name: "_vercel_jwt", value: m[1], domain: new URL(BASE).hostname, path: "/", secure: true, httpOnly: true, sameSite: "Lax" } : null);
}
async function device(name, { route } = {}) {
  const d = DEVICES[name];
  const key = d.engine === webkit ? "webkit" : "chromium";
  browsers[key] ??= await d.engine.launch(d.engine === chromium ? { channel: "chrome" } : {});
  const ctx = await browsers[key].newContext({ viewport: d.viewport, deviceScaleFactor: 2, isMobile: d.engine === chromium, hasTouch: true, userAgent: d.ua });
  const c = await vercelCookie();
  if (c) await ctx.addCookies([c]);
  await ctx.route("**/*", (r) => {
    const u = r.request().url();
    if (route && route(r)) return;
    const ours = u.startsWith(BASE + "/") || (OFF_BASE && u.startsWith(OFF_BASE + "/"));
    if (BYPASS && ours) return r.continue({ headers: { ...r.request().headers(), "x-vercel-protection-bypass": BYPASS } });
    return ours || u.startsWith(API + "/") ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  const p = await ctx.newPage();
  return { ctx, p };
}
const go = async (p, path, base = BASE) => (await p.goto(base + path, { waitUntil: "networkidle" }))?.status();

const ADMIN =
  sql(`select id from auth.users where email = 'release-admin@example.test'`) ||
  sql(`insert into auth.users (id, email, aud, role, email_confirmed_at, raw_user_meta_data, instance_id)
    values (gen_random_uuid(), 'release-admin@example.test', 'authenticated', 'authenticated', now(), '{"full_name":"Release Admin"}', '00000000-0000-0000-0000-000000000000') returning id`);
function prepare(name, o = {}) {
  const token = randomBytes(32).toString("base64url");
  const data = JSON.stringify({ serviceType: o.category ?? "florist", businessName: name, city: "Parramatta", eventTypes: ["Wedding", "Corporate"], pricingModel: "quote", instagram: `qa_cfh_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`, bio: "", bioSource: "assisted" }).replace(/'/g, "''");
  const id = sql(
    `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, ${o.email ? `'${o.email}'` : "null"}, ${o.email ? "'owner_provided'" : "null"}, ${o.prospectId ? `'${o.prospectId}'` : "null"}, '${ADMIN}', 'QA: owner said yes in an Instagram DM', now(), ${o.expired ? "now() - interval '1 minute'" : "now() + interval '14 days'"})`
  );
  if (!o.notPilot) sql(`update public.vendor_listing_drafts set campaign = 'claim-first-pilot' where id = '${id}'`);
  return { id, token };
}
const confirmNavCounts = [];
// The owner signs in exactly as the email's button would (new account: unconfirmed until this link).
async function signIn(p, email, next, base = BASE) {
  await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: false }) });
  const r = await (await fetch(`${API}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "magiclink", email }) })).json();
  const th = r.hashed_token ?? r.properties?.hashed_token;
  await go(p, `/auth/confirm?token_hash=${th}&type=email&next=${encodeURIComponent(next)}`, base);
  confirmNavCounts.push(await p.locator('nav[aria-label="Main"]').count());
  await p.getByRole("button", { name: /Continue/ }).first().click({ noWaitAfter: true });
  await p.waitForURL((u) => !u.pathname.startsWith("/auth/confirm"), { timeout: 30000 });
  await p.waitForLoadState("networkidle");
}
async function tickAndClaim(p) {
  await p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
  await p.getByRole("button", { name: "Claim my profile" }).click();
}
async function axe(p, label) {
  if (!AXE) return;
  await p.addScriptTag({ content: AXE });
  const v = await p.evaluate(async () =>
    (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] })).violations.map(
      (x) => `${x.impact}:${x.id}(${x.nodes.length}: ${x.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} "${(n.html || "").replace(/<[^>]+>/g, "").trim().slice(0, 40)}"`).join("; ")})`
    )
  );
  const bad = v.filter((x) => /^(critical|serious)/.test(x));
  ok(`Accessibility (axe, WCAG A/AA): ${label}: no critical or serious issues`, bad.length === 0, v.join(", ") || "none");
}
const listingOf = (draftId) => sql(`select provider_id from public.vendor_listing_drafts where id = '${draftId}'`);
const since = new Date(Date.now() - 2000).toISOString();

// 1. The whole journey on every profile: claim (timed), then finish to submitted (timed).
for (const name of Object.keys(DEVICES)) {
  const email = `cfh-${name}-${run}@example.com`;
  const d = prepare(`CFH ${name} ${run}`, { email });
  const { ctx, p } = await device(name);
  const shots = `${out}/${name}`;
  try {
    const t0 = Date.now();
    await go(p, `/become-a-vendor/claim/${d.token}`);
    await p.screenshot({ path: `${shots}-1-claim.png`, fullPage: true });
    if (name === "android-chrome") await axe(p, "claim page");
    await signIn(p, email, `/become-a-vendor/claim/${d.token}`);
    await tickAndClaim(p);
    await p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 });
    const tClaim = Date.now() - t0;
    await p.screenshot({ path: `${shots}-2-saved.png`, fullPage: true });
    if (name === "android-chrome") await axe(p, "saved screen");
    const sp = listingOf(d.id);
    ok(`${name}: claimed and saved privately`, !!sp && sql(`select status from public.service_providers where id = '${sp}'`) === "draft");
    ok(`${name}: ownership verified by the owner's email`, sql(`select ownership_method || '|' || (ownership_verified_at is not null)::text from public.vendor_listing_drafts where id = '${d.id}'`) === "email_match|true");
    const user = sql(`select id from auth.users where email = '${email}'`);
    const docs = sql(`select string_agg(distinct document, ',' order by document) from public.legal_consents where user_id::text = '${user}' and status in ('accepted','acknowledged')`);
    ok(`${name}: the one tick recorded every document`, ["customer_terms", "privacy_policy", "vendor_agreement", "vendor_fee_schedule"].every((x) => docs.includes(x)), docs);
    ok(`${name}: no "Before you continue" prompt after claiming`, (await p.getByText("Before you continue").count()) === 0);

    const t1 = Date.now();
    await p.getByText("Finish my profile", { exact: true }).click();
    await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 30000 });
    await p.getByText("1 needed to submit").first().waitFor({ timeout: 30000 });
    if (name === "android-chrome") await axe(p, "finish page");
    await p.locator("#finish-abn").fill("53004085616");
    await p.getByRole("button", { name: "Save ABN" }).click();
    await p.getByText("Photos of your work").first().waitFor({ timeout: 30000 });
    if (PHOTO) {
      await p.locator('input[type="file"][aria-label="Choose photos or videos"]').setInputFiles(PHOTO);
      await p.getByText(/photo added|photos added/i).first().waitFor({ timeout: 60000 }).catch(() => {});
    }
    const looks = p.getByRole("button", { name: /Looks right: use it|Save description/ });
    if (await looks.count()) {
      await looks.first().click();
      await p.getByText("Saved.").first().waitFor({ timeout: 15000 }).catch(() => {});
    }
    await p.getByRole("button", { name: /Confirm quote details|Save quote details/ }).click();
    // The quote form's own confirmation (the description shows "Saved." too).
    await p.locator("form", { hasText: "How customers see your price" }).getByRole("status").waitFor({ timeout: 20000 }).catch(() => {});
    await go(p, "/vendor-dashboard/finish");
    await p.screenshot({ path: `${shots}-3-finish.png`, fullPage: true });
    await p.getByRole("button", { name: "Submit for review" }).click();
    await wait(3000);
    const tFinish = Date.now() - t1;
    const st = sql(`select status from public.service_providers where id = '${sp}'`);
    ok(`${name}: submitted with ONE photo (1-photo rule live on staging)`, st === "pending_review" && sql(`select count(*) from public.portfolio_items where provider_id = '${sp}'`) === "1", st);
    // Download what was stored and inspect it: resized, and no EXIF/GPS left.
    const obj = sql(`select name from storage.objects where bucket_id='portfolio' and owner_id = '${user}' order by created_at desc limit 1`);
    const bytes = obj ? Buffer.from(await (await fetch(`${API}/storage/v1/object/authenticated/portfolio/${obj}`, { headers: h })).arrayBuffer()) : Buffer.alloc(0);
    const f = `${out}/${name}-stored.jpg`;
    writeFileSync(f, bytes);
    const info = bytes.length
      ? execSync(`python3 -c "from PIL import Image;import sys;i=Image.open(sys.argv[1]);e=i.getexif();print(i.size[0],i.size[1],bool(e.get_ifd(0x8825)),len(e))" ${f}`).toString().trim().split(" ")
      : [];
    ok(`${name}: photo resized (long edge <= 2560 px) and its GPS location removed`, info.length === 4 && Math.max(+info[0], +info[1]) <= 2560 && info[2] === "False",
      `stored ${Math.round(bytes.length / 1024)} KB, ${info[0]}x${info[1]}, GPS ${info[2]}, EXIF tags ${info[3]} (original ${PHOTO ? Math.round(readFileSync(PHOTO).length / 1024) : "?"} KB, 4032x3024, GPS)`);
    notes.push(`${name}: claim ${Math.round(tClaim / 1000)} s (sign-in by link, no email wait), finish to submitted ${Math.round(tFinish / 1000)} s (automated)`);
  } catch (e) {
    ok(`${name}: journey completed`, false, String(e.message).split("\n")[0]);
    await p.screenshot({ path: `${shots}-error.png`, fullPage: true }).catch(() => {});
  }
  await ctx.close();
}

// 2. Security.
await (async () => {
  // a. Stolen / forwarded link, signed in as someone else: refused, nothing claimed.
  const owner = `cfh-owner-${run}@example.com`;
  const d = prepare(`CFH Stolen ${run}`, { email: owner });
  const thief = await device("android-chrome");
  await signIn(thief.p, `cfh-thief-${run}@example.com`, `/become-a-vendor/claim/${d.token}`);
  await tickAndClaim(thief.p);
  await thief.p.waitForLoadState("networkidle");
  await wait(2000);
  ok("Stolen link (other account): no listing, claim not taken", !listingOf(d.id) && sql(`select claimed_at is null from public.vendor_listing_drafts where id = '${d.id}'`) === "t", thief.p.url());
  ok("Stolen link: the page doesn't reveal the owner's full email", !(await thief.p.content()).includes(owner));
  await thief.p.screenshot({ path: `${out}/security-stolen.png`, fullPage: true });
  await thief.ctx.close();

  // b. Pre-bound email can't be swapped: an injected email field is ignored.
  const anon = await device("android-chrome");
  await go(anon.p, `/become-a-vendor/claim/${d.token}`);
  await anon.p.evaluate(() => {
    const f = [...document.forms].find((x) => x.textContent.includes("Claim your profile"));
    const i = document.createElement("input");
    i.type = "hidden"; i.name = "email"; i.value = "attacker@example.com";
    f.appendChild(i);
  });
  await tickAndClaim(anon.p);
  await anon.p.waitForLoadState("networkidle");
  await wait(2000);
  ok("Pre-bound email: an injected address is ignored (no account made for it)", sql(`select count(*) from auth.users where email = 'attacker@example.com'`) === "0");
  await anon.ctx.close();

  // c. Simultaneous claims by the owner in two browsers: exactly one listing.
  const twin = `cfh-twin-${run}@example.com`;
  const t = prepare(`CFH Twin ${run}`, { email: twin });
  const A = await device("android-chrome");
  const B = await device("android-chrome");
  await signIn(A.p, twin, `/become-a-vendor/claim/${t.token}`);
  await signIn(B.p, twin, `/become-a-vendor/claim/${t.token}`);
  for (const x of [A, B]) await x.p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
  await Promise.all([A, B].map((x) => x.p.getByRole("button", { name: "Claim my profile" }).click()));
  await Promise.all([A, B].map((x) => x.p.waitForLoadState("networkidle")));
  await wait(3000);
  ok("Simultaneous claims: exactly one listing", sql(`select count(*) from public.service_providers sp join auth.users u on u.id = sp.owner_user_id where u.email = '${twin}'`) === "1");
  // d. Duplicate claim afterwards by another account: refused.
  const late = await device("iphone-safari");
  await signIn(late.p, `cfh-late-${run}@example.com`, `/become-a-vendor/claim/${t.token}`);
  const formThere = await late.p.getByRole("button", { name: "Claim my profile" }).count();
  if (formThere) await tickAndClaim(late.p);
  await late.p.waitForLoadState("networkidle");
  ok("Duplicate claim by another account after it's saved: refused", sql(`select count(*) from public.service_providers sp join auth.users u on u.id = sp.owner_user_id where u.email = 'cfh-late-${run}@example.com'`) === "0");
  for (const x of [A, B, late]) await x.ctx.close();

  // e. Email sign-in can't skip ownership: a draft without the owner's email stays unverified,
  //    and approval is refused by the database until the code is confirmed.
  const typed = `cfh-typed-${run}@example.com`;
  const n = prepare(`CFH Typed ${run}`);
  const T = await device("facebook-android");
  await signIn(T.p, typed, `/become-a-vendor/claim/${n.token}`);
  await tickAndClaim(T.p);
  await T.p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 }).catch(() => {});
  const sp = listingOf(n.id);
  ok("Typed email: saved, ownership NOT verified (channel code pending)", !!sp && sql(`select ownership_method || '|' || (ownership_verified_at is null)::text from public.vendor_listing_drafts where id = '${n.id}'`) === "channel_code|true");
  ok("Typed email: saved screen says we'll message a code (no false 'verified')", (await T.p.getByText(/we'll message a short code/i).count()) > 0);
  let refused = false;
  try {
    sql(`update public.service_providers set status = 'approved' where id = '${sp}'`);
  } catch {
    refused = true;
  }
  ok("Typed email: the database refuses approval until ownership is confirmed", refused || sql(`select status from public.service_providers where id = '${sp}'`) !== "approved");
  await T.ctx.close();

  // f. Link previews (Facebook, Instagram, WhatsApp, iMessage bots) can't open or claim an invitation.
  const lp = prepare(`CFH Preview ${run}`, { email: `cfh-preview-${run}@example.com` });
  for (const ua of ["facebookexternalhit/1.1", "Instagram 357.0 (preview)", "WhatsApp/2.24", "Mozilla/5.0 (compatible; Twitterbot/1.0)", "Slackbot-LinkExpanding 1.0"]) {
    await fetch(`${BASE}/become-a-vendor/claim/${lp.token}`, { headers: { "user-agent": ua, ...(BYPASS ? { "x-vercel-protection-bypass": BYPASS } : {}) } });
  }
  ok("Link previews: opening the link doesn't mark it opened, claim it or use it up", sql(`select (claim_opened_at is null)::text || '|' || (claimed_at is null)::text || '|' || (revoked_at is null)::text from public.vendor_listing_drafts where id = '${lp.id}'`) === "true|true|true");

  // g. Someone holding a FORWARDED link presses "Not interested": nothing is
  //    revoked, the business isn't marked do-not-contact, the owner can still
  //    claim. The request is logged for staff to confirm with the owner.
  const fo = `cfh-fwdowner-${run}@example.com`;
  // The prospect is attached when the draft is prepared (a guard forbids changing it later).
  const pid = sql(`insert into public.vendor_prospects (business_name, category, stage, notes) values ('CFH Forwarded ${run}', 'florist', 'interested', 'QA synthetic') returning id`);
  const fw = prepare(`CFH Forwarded ${run}`, { email: fo, prospectId: pid });
  const X = await device("android-chrome");
  await go(X.p, `/become-a-vendor/claim/${fw.token}`);
  await X.p.getByText(/Not your business, not interested/).click();
  await X.p.getByRole("button", { name: "Not interested" }).click();
  await X.p.getByRole("status").first().waitFor({ timeout: 15000 }).catch(() => {});
  ok("Forwarded link 'Not interested': invitation NOT revoked, business NOT marked do-not-contact",
    sql(`select (revoked_at is null)::text from public.vendor_listing_drafts where id = '${fw.id}'`) === "true" && sql(`select do_not_contact::text from public.vendor_prospects where id = '${pid}'`) === "false");
  ok("Forwarded link 'Not interested': logged once for staff to confirm", sql(`select count(*) from public.vendor_listing_draft_events where draft_id = '${fw.id}' and action = 'removal_requested'`) === "1");
  ok("Forwarded link 'Not interested': doesn't claim to have deleted anything", (await X.p.getByText(/passed this to our team/).count()) > 0 && (await X.p.getByText(/deleted this draft/).count()) === 0);
  await X.ctx.close();
  const Own = await device("iphone-safari");
  await signIn(Own.p, fo, `/become-a-vendor/claim/${fw.token}`);
  await tickAndClaim(Own.p);
  await Own.p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 }).catch(() => {});
  ok("Forwarded link 'Not interested': the genuine owner can still claim", Own.p.url().includes("/saved") && !!listingOf(fw.id), Own.p.url());
  await Own.ctx.close();
  // The synthetic prospect stays linked to its (now claimed) draft; it's
  // recognisable by its QA note and name (staging only).
})().catch((e) => ok("Security scenarios completed", false, String(e.message).split("\n")[0]));

// 3. Real-life interruptions.
await (async () => {
  // a. Undeliverable address (typo'd domain): told straight away, no dead-end code screen.
  const n = prepare(`CFH Undeliverable ${run}`);
  const U = await device("android-chrome");
  sql("delete from public.rate_limit_buckets"); // staging only: every test run shares one IP
  await go(U.p, `/become-a-vendor/claim/${n.token}`);
  await U.p.locator("#claim-email").fill(`cfh-typo-${run}@example.com`);
  await tickAndClaim(U.p);
  const msg = U.p.getByText(/can't send to that address|couldn't send a code/i).first();
  await msg.waitFor({ timeout: 15000 }).catch(() => {});
  ok("Undeliverable address: a clear message on the claim page, no dead-end code screen", (await msg.count()) > 0 && !U.p.url().includes("/sign-in"), (await msg.textContent().catch(() => "")) ?? "");
  await U.p.screenshot({ path: `${out}/undeliverable.png`, fullPage: true });
  await U.ctx.close();

  // b. Closed the browser before claiming: the link still works later.
  const later = `cfh-later-${run}@example.com`;
  const l = prepare(`CFH Later ${run}`, { email: later });
  const L1 = await device("instagram-ios");
  await go(L1.p, `/become-a-vendor/claim/${l.token}`);
  await L1.ctx.close();
  const L2 = await device("iphone-safari");
  await signIn(L2.p, later, `/become-a-vendor/claim/${l.token}`);
  await tickAndClaim(L2.p);
  await L2.p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 }).catch(() => {});
  ok("Closed before claiming, back later in Safari: claims fine", L2.p.url().includes("/saved"), L2.p.url());

  // c. Failed photo upload, then retry; then close the browser and come back on another device.
  await go(L2.p, "/vendor-dashboard/finish");
  await L2.p.getByText("Photos of your work").first().waitFor({ timeout: 30000 });
  if (PHOTO) {
    // The connection drops mid-upload (WebKit never hands this upload to
    // Playwright's request routing, so go offline for real instead).
    await L2.ctx.setOffline(true);
    await L2.p.locator('input[type="file"][aria-label="Choose photos or videos"]').setInputFiles(PHOTO);
    await L2.p.getByText(/couldn't upload|Check your connection|didn't finish/i).first().waitFor({ timeout: 30000 }).catch(() => {});
    await L2.p.screenshot({ path: `${out}/upload-failed.png`, fullPage: true });
    await L2.ctx.setOffline(false);
    ok("Failed photo upload: says so and how to fix it", (await L2.p.getByText(/couldn't upload|Check your connection|didn't finish/i).count()) > 0);
    await L2.p.locator('input[type="file"][aria-label="Choose photos or videos"]').setInputFiles(PHOTO);
    await L2.p.getByText(/photo added/i).first().waitFor({ timeout: 60000 }).catch(() => {});
    ok("Retry after a failed upload works", (await L2.p.getByText(/photo added/i).count()) > 0);
  }
  await L2.p.locator("#finish-abn").fill("53004085616");
  await L2.p.getByRole("button", { name: "Save ABN" }).click();
  await wait(2500);
  await L2.ctx.close();
  const L3 = await device("android-chrome");
  await signIn(L3.p, later, "/vendor-dashboard/finish");
  await L3.p.getByText("Photos of your work").first().waitFor({ timeout: 30000 }).catch(() => {});
  const sp = listingOf(l.id);
  ok("Came back on another device: ABN and photo still there", sql(`select (abn is not null)::text from public.service_providers where id = '${sp}'`) === "true" && Number(sql(`select count(*) from public.portfolio_items where provider_id = '${sp}'`)) >= 1);
  ok("Came back: lands on their own listing, nothing to redo", L3.p.url().includes("/vendor-dashboard"), L3.p.url());
  await L3.ctx.close();

  // d. Slow mobile connection (Chromium, ~1.6 Mbps down, 150 ms): claim page and saving still work.
  const slow = `cfh-slow-${run}@example.com`;
  const s = prepare(`CFH Slow ${run}`, { email: slow });
  const S = await device("android-chrome");
  const cdp = await S.ctx.newCDPSession(S.p);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 94_000 });
  const t0 = Date.now();
  await go(S.p, `/become-a-vendor/claim/${s.token}`);
  const tPage = Date.now() - t0;
  await signIn(S.p, slow, `/become-a-vendor/claim/${s.token}`);
  const t1 = Date.now();
  await tickAndClaim(S.p);
  await S.p.waitForURL("**/become-a-vendor/saved", { timeout: 60000 }).catch(() => {});
  ok("Slow 3G: claim still completes", S.p.url().includes("/saved"), `claim page ${Math.round(tPage / 1000)} s, claim to saved ${Math.round((Date.now() - t1) / 1000)} s`);
  await S.ctx.close();
})().catch((e) => ok("Interruption scenarios completed", false, String(e.message).split("\n")[0]));

// 5. Focused journey, invitations and the fallback (regressions for issues found on hosted staging).
await (async () => {
  // a. No bottom navigation on the focused claim pages, and the main button isn't covered.
  const fe = `cfh-focus-${run}@example.com`;
  const f = prepare(`CFH Focus ${run}`, { email: fe });
  const F = await device("iphone-safari");
  await go(F.p, `/become-a-vendor/claim/${f.token}`);
  ok("Claim page: no bottom navigation", (await F.p.locator('nav[aria-label="Main"]').count()) === 0);
  // Ticked first: until then the button is (rightly) disabled, and a disabled
  // button doesn't take pointer hits, so the hit test would miss it.
  await F.p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
  const btn = F.p.getByRole("button", { name: "Claim my profile" });
  await btn.scrollIntoViewIfNeeded();
  const covered = await btn.evaluate((b) => {
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !(hit && (hit === b || b.contains(hit))) || r.bottom > window.innerHeight;
  });
  ok("Claim page: 'Claim my profile' is fully visible and tappable (nothing on top of it)", !covered);
  ok("Claim page: says 'Free to list' at most once", (await F.p.getByText(/free to list/i).count()) <= 1, String(await F.p.getByText(/free to list/i).count()));
  ok("Claim page: a clear way to leave and come back later", (await F.p.getByText(/Not ready yet\? Close this page/i).count()) > 0);
  await F.p.screenshot({ path: `${out}/focus-claim.png`, fullPage: false });
  await signIn(F.p, fe, `/become-a-vendor/claim/${f.token}`);
  await tickAndClaim(F.p);
  await F.p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 });
  ok("Email sign-in page (/auth/confirm): no bottom navigation", confirmNavCounts.length > 0 && confirmNavCounts.every((n) => n === 0), confirmNavCounts.join(","));
  ok("Saved screen: no bottom navigation", (await F.p.locator('nav[aria-label="Main"]').count()) === 0);
  await F.p.screenshot({ path: `${out}/focus-saved.png`, fullPage: false });
  await go(F.p, "/vendor-dashboard/finish");
  await F.p.getByText("Photos of your work").first().waitFor({ timeout: 30000 });
  ok("Finish page: the offer to set it up for them appears once", (await F.p.getByText(/We can add your photos and package for you/i).count()) === 1);
  await F.ctx.close();

  // b. Already claimed: opening the link again (signed out) says so, no second claim form.
  const A = await device("android-chrome");
  await go(A.p, `/become-a-vendor/claim/${f.token}`);
  ok("Claimed link opened again: 'already saved', no claim form", (await A.p.getByText("Your listing is already saved").count()) > 0 && (await A.p.getByRole("button", { name: "Claim my profile" }).count()) === 0);
  await A.ctx.close();

  // c. Expired invitation (14 days): one tap asks for a new link, logged once, no claim possible.
  const x = prepare(`CFH Expired ${run}`, { email: `cfh-expired-${run}@example.com`, expired: true });
  const X = await device("instagram-ios");
  await go(X.p, `/become-a-vendor/claim/${x.token}`);
  ok("Expired link: says it has expired, no claim form", (await X.p.getByText("This invitation has expired").count()) > 0 && (await X.p.getByRole("button", { name: "Claim my profile" }).count()) === 0);
  await X.p.getByRole("button", { name: "Ask for a new link" }).click();
  await X.p.getByRole("status").filter({ hasText: /new link/ }).waitFor({ timeout: 15000 }).catch(() => {});
  ok("Expired link: 'Ask for a new link' confirms", (await X.p.getByText(/We'll send you a new link/).count()) > 0);
  await X.p.screenshot({ path: `${out}/expired.png`, fullPage: false });
  await go(X.p, `/become-a-vendor/claim/${x.token}`);
  await X.p.getByRole("button", { name: "Ask for a new link" }).click();
  await wait(2500);
  ok("Expired link: asking twice logs one request (no spam to the team)", sql(`select count(*) from public.vendor_listing_draft_events where draft_id = '${x.id}' and action = 'link_requested'`) === "1");
  await X.ctx.close();

  // d. Reissue (what Admin -> Vendor drafts -> New link does): same draft, new token; the old link stops working.
  const fresh = randomBytes(32).toString("base64url");
  sql(`update public.vendor_listing_drafts set token_hash = '${createHash("sha256").update(fresh).digest("hex")}', expires_at = now() + interval '14 days', revoked_at = null where id = '${x.id}'`);
  const R = await device("android-chrome");
  await go(R.p, `/become-a-vendor/claim/${x.token}`);
  ok("Reissued: the old link no longer opens the claim form", (await R.p.getByRole("button", { name: "Claim my profile" }).count()) === 0);
  await go(R.p, `/become-a-vendor/claim/${fresh}`);
  ok("Reissued: the new link opens the same prepared listing", (await R.p.getByRole("button", { name: "Claim my profile" }).count()) === 1 && sql(`select count(*) from public.vendor_listing_drafts where data->>'businessName' = 'CFH Expired ${run}'`) === "1");
  await R.ctx.close();

  // e. Cancelled invitation: no claim, even by the right person.
  const c = prepare(`CFH Cancelled ${run}`, { email: `cfh-cancel-${run}@example.com` });
  sql(`update public.vendor_listing_drafts set revoked_at = now() where id = '${c.id}'`);
  const C = await device("iphone-safari");
  await signIn(C.p, `cfh-cancel-${run}@example.com`, `/become-a-vendor/claim/${c.token}`);
  ok("Cancelled link: says so, no claim form even for the right email", (await C.p.getByText("This invitation was cancelled").count()) > 0 && (await C.p.getByRole("button", { name: "Claim my profile" }).count()) === 0);
  await C.ctx.close();

  // f. Pilot mode: an invitation outside the pilot keeps the current flow.
  const ne = `cfh-nonpilot-${run}@example.com`;
  const np = prepare(`CFH NonPilot ${run}`, { email: ne, notPilot: true });
  const N = await device("android-chrome");
  await go(N.p, `/become-a-vendor/claim/${np.token}`);
  const isOld = (await N.p.getByRole("button", { name: "Claim my profile" }).count()) === 0 && (await N.p.getByRole("button", { name: /Looks right: save it as mine|Review and edit my listing/ }).count()) > 0;
  ok("Pilot mode: invitations outside the pilot keep the current flow", isOld);

  // g. Fallback save screen: an owner who already accepted the current agreement isn't asked again.
  await signIn(N.p, ne, `/become-a-vendor/claim/${np.token}`);
  const nu = sql(`select id from auth.users where email = '${ne}'`);
  sql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${nu}","role":"authenticated"}', true);
    select public.record_legal_acceptance(array['customer_terms','privacy_policy','cancellation_policy','vendor_agreement','vendor_fee_schedule'], 'vendor_onboarding'); commit;`);
  const consentsBefore = sql(`select count(*) from public.legal_consents where user_id::text = '${nu}'`);
  await N.p.getByRole("button", { name: /Looks right: save it as mine/ }).click().catch(() => {});
  await N.p.waitForURL("**/become-a-vendor/save**", { timeout: 30000 }).catch(() => {});
  if (N.p.url().includes("/save")) {
    ok("Fallback save screen: 'already accepted', no second agreement tick", (await N.p.getByText(/already accepted the/i).count()) > 0 && (await N.p.getByRole("checkbox", { name: /Vendor Service Agreement/i }).count()) === 0);
    await N.p.screenshot({ path: `${out}/fallback-save.png`, fullPage: true });
    const save = N.p.getByRole("button", { name: /Save my listing|Save listing|Save/ }).last();
    await save.click().catch(() => {});
    await N.p.waitForURL((u) => !u.pathname.endsWith("/save"), { timeout: 30000 }).catch(() => {});
    ok("Fallback save: listing created without recording the agreement twice", !!listingOf(np.id) && sql(`select count(*) from public.legal_consents where user_id::text = '${nu}'`) === consentsBefore, `consents ${consentsBefore} -> ${sql(`select count(*) from public.legal_consents where user_id::text = '${nu}'`)}`);
  } else ok("Fallback save screen reached", false, N.p.url());
  await N.ctx.close();

  // h. Flag turned off afterwards: a vendor who claimed and saved under claim-first carries on as normal.
  if (OFF_BASE) {
    const O = await device("android-chrome");
    await signIn(O.p, fe, "/vendor-dashboard/finish", OFF_BASE);
    await O.p.getByText("Photos of your work").first().waitFor({ timeout: 30000 }).catch(() => {});
    ok("CLAIM_FIRST off later: the saved vendor signs in and finishes as normal", O.p.url().startsWith(OFF_BASE + "/vendor-dashboard") && (await O.p.getByText("Photos of your work").count()) > 0, O.p.url());
    await O.p.screenshot({ path: `${out}/flag-off-finish.png`, fullPage: false });
    await go(O.p, `/become-a-vendor/claim/${f.token}`, OFF_BASE);
    ok("CLAIM_FIRST off later: the claimed link still can't be claimed again", (await O.p.getByRole("button", { name: "Claim my profile" }).count()) === 0);
    await O.ctx.close();
  }
})().catch((e) => ok("Focused journey and invitation scenarios completed", false, String(e.message).split("\n")[0]));

// 4. Analytics on staging: steps recorded, nothing sensitive, synthetic accounts recognisable.
const ev = sql(`select string_agg(event || ':' || n, ',' order by event) from (select event, count(*) n from public.funnel_events where created_at >= '${since}' group by event) x`);
ok("Funnel steps recorded on staging", /claim_saved:\d+/.test(ev) && /photo_added:\d+/.test(ev) && /abn_added:\d+/.test(ev), ev);
const leak = sql(`select count(*) from public.funnel_events where created_at >= '${since}' and (detail ~ '[0-9]{6}' or detail ~ '@' or detail ~ '[A-Za-z0-9_-]{30,}')`);
ok("Funnel: no codes, emails or claim tokens", leak === "0");

for (const b of Object.values(browsers)) await b.close();
const passed = results.filter((r) => r.startsWith("PASS")).length;
const report = [...results, "", ...notes, "", `${passed}/${results.length} passed`].join("\n");
writeFileSync(`${out}/results.txt`, report);
console.log(report);
