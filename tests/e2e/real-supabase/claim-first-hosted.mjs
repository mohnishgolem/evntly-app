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
    if (BYPASS && u.startsWith(BASE + "/")) return r.continue({ headers: { ...r.request().headers(), "x-vercel-protection-bypass": BYPASS } });
    return u.startsWith(BASE + "/") || u.startsWith(API + "/") ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  const p = await ctx.newPage();
  return { ctx, p };
}
const go = async (p, path) => (await p.goto(BASE + path, { waitUntil: "networkidle" }))?.status();

const ADMIN =
  sql(`select id from auth.users where email = 'release-admin@example.test'`) ||
  sql(`insert into auth.users (id, email, aud, role, email_confirmed_at, raw_user_meta_data, instance_id)
    values (gen_random_uuid(), 'release-admin@example.test', 'authenticated', 'authenticated', now(), '{"full_name":"Release Admin"}', '00000000-0000-0000-0000-000000000000') returning id`);
function prepare(name, o = {}) {
  const token = randomBytes(32).toString("base64url");
  const data = JSON.stringify({ serviceType: o.category ?? "florist", businessName: name, city: "Parramatta", eventTypes: ["Wedding", "Corporate"], pricingModel: "quote", instagram: `qa_cfh_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`, bio: "", bioSource: "assisted" }).replace(/'/g, "''");
  const id = sql(
    `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, ${o.email ? `'${o.email}'` : "null"}, ${o.email ? "'owner_provided'" : "null"}, null, '${ADMIN}', 'QA: owner said yes in an Instagram DM', now(), ${o.expired ? "now() - interval '1 minute'" : "now() + interval '14 days'"})`
  );
  if (!o.notPilot) sql(`update public.vendor_listing_drafts set campaign = 'claim-first-pilot' where id = '${id}'`);
  return { id, token };
}
// The owner signs in exactly as the email's button would (new account: unconfirmed until this link).
async function signIn(p, email, next) {
  await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: false }) });
  const r = await (await fetch(`${API}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "magiclink", email }) })).json();
  const th = r.hashed_token ?? r.properties?.hashed_token;
  await go(p, `/auth/confirm?token_hash=${th}&type=email&next=${encodeURIComponent(next)}`);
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
    let failOnce = true;
    await L2.ctx.route("**/storage/v1/object/portfolio/**", (r) => (failOnce ? ((failOnce = false), r.abort("failed")) : r.continue()));
    await L2.p.locator('input[type="file"][aria-label="Choose photos or videos"]').setInputFiles(PHOTO);
    await L2.p.getByText(/couldn't upload|Check your connection/i).first().waitFor({ timeout: 30000 }).catch(() => {});
    await L2.p.screenshot({ path: `${out}/upload-failed.png`, fullPage: true });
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
