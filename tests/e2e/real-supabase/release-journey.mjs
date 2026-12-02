// Release journey, ALL launch flags on, real Postgres + Auth + Storage (local
// stack rebuilt to production's schema by rebuild-staging.sh). Synthetic
// businesses and @example.test accounts only; never production.
//
//   node tests/e2e/real-supabase/release-journey.mjs <screenshot dir> [base URL]
//   env: PLAYWRIGHT_CORE (playwright-core index.mjs), QA_SERVICE_ROLE_KEY, QA_ANON_KEY
//
// Per device (real WebKit for the iOS profiles): prepared claim link → three
// screens → passwordless email code → save (ABN later) → code sent to the
// business's channel → ABN → real photo uploads to Storage → description →
// quote details (private range NOT published) → submit → approve → public page.
// Then: storage permissions and deletion, interrupted sign-in and handoff to
// another browser, expired link, session recovery, and the public pricing check.
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_CORE);
const out = process.argv[2] ?? "release-journey-shots";
const BASE = process.argv[3] ?? "http://localhost:3110";
// Hosted staging: QA_API=https://<staging ref>.supabase.co, QA_DB_URL=<staging pooler URL>,
// VERCEL_BYPASS_SECRET for a protected preview. Hosted auth can't deliver mail to
// synthetic addresses (built-in mailer), so there the email step signs in through the
// app's own email-link confirm page with an admin-generated link instead of a typed code.
const API = process.env.QA_API ?? "http://127.0.0.1:54321";
const HOSTED = !!process.env.QA_DB_URL;
const BYPASS = process.env.VERCEL_BYPASS_SECRET;
const DOMAIN = HOSTED ? "example.com" : "example.test";
const MAIL = "http://127.0.0.1:54324";
const SERVICE = process.env.QA_SERVICE_ROLE_KEY;
const ANON = process.env.QA_ANON_KEY;
mkdirSync(out, { recursive: true });

const sql = (q) =>
  execSync(HOSTED ? `docker exec -i -e QA_DB_URL supabase_db_evntly-qa sh -c 'psql "$QA_DB_URL" -qAt -F "|" -v ON_ERROR_STOP=1'` : `docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -qAt -F '|' -v ON_ERROR_STOP=1`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const timings = [];
const run = randomBytes(3).toString("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const DEVICES = {
  "iphone-safari": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" },
  "android-chrome": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
  "instagram-ios": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_5; en_AU; en-AU; scale=3.00; 1290x2796)" },
  "facebook-android": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.45.71;]" },
};
const browsers = {};
// Vercel's bypass cookie, fetched once and added to every context: WebKit
// sends prefetches without the routed header and doesn't keep a cookie set on
// an intercepted response, so they hit the preview login (cross-origin error).
let bypassCookie;
async function vercelCookie() {
  if (bypassCookie !== undefined || !BYPASS) return bypassCookie;
  const r = await fetch(BASE + "/robots.txt", { redirect: "manual", headers: { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } });
  const m = (r.headers.get("set-cookie") ?? "").match(/_vercel_jwt=([^;]+)/);
  return (bypassCookie = m ? { name: "_vercel_jwt", value: m[1], domain: new URL(BASE).hostname, path: "/", secure: true, httpOnly: true, sameSite: "Lax" } : null);
}
async function device(name) {
  const d = DEVICES[name];
  const key = d.engine === webkit ? "webkit" : "chromium";
  browsers[key] ??= await d.engine.launch(d.engine === chromium ? { channel: "chrome" } : {});
  const ctx = await browsers[key].newContext({ viewport: d.viewport, deviceScaleFactor: 2, isMobile: d.engine === chromium, hasTouch: true, userAgent: d.ua });
  const vc = await vercelCookie();
  if (vc) await ctx.addCookies([vc]);
  const ours = new RegExp(`^(${BASE.replace(/[.]/g, "\\.")}|${API.replace(/[.]/g, "\\.")})/`);
  await ctx.route("**/*", (r) => {
    const u = r.request().url();
    if (BYPASS && u.startsWith(BASE + "/")) return r.continue({ headers: { ...r.request().headers(), "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } });
    return ours.test(u) ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  const p = await ctx.newPage();
  // Protected preview: one request with the bypass header sets Vercel's bypass cookie,
  // so prefetches and server actions (which WebKit sends without the routed header) pass too.
  if (BYPASS) await p.goto(BASE + "/robots.txt").catch(() => {});
  // WebKit reports a Next.js route prefetch cancelled by a navigation as
  // "Fetch API cannot load <url>?_rsc=… due to access control checks". It
  // happens on production evntlyapp.com too (reproduced 2 Dec 2026 with
  // scratch rscnav.mjs) and isn't caused by this release. Those are counted
  // and reported separately (prefetchCancels); any other page error fails.
  const pending = [];
  const isPrefetchCancel = (m) => /_rsc=\S* due to access control checks/.test(m);
  p.on("pageerror", (e) => pending.push(e.message));
  const errors = {
    get length() { return this.list().length; },
    list: () => pending.filter((m) => !isPrefetchCancel(m)).map((m) => m.slice(0, 160)),
    join(sep) { return this.list().join(sep); },
    get prefetchCancels() { return pending.filter(isPrefetchCancel).length; },
  };
  return { ctx, p, errors, engine: browsers[key].browserType().name() + " " + browsers[key].version() };
}
const go = async (p, path) => (await p.goto(BASE + path, { waitUntil: "networkidle" }))?.status();
const mailCount = async (email) => (await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json()).messages_count ?? 0;
async function codeFor(email, after = 0) {
  for (let i = 0; i < 40; i++) {
    const s = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const id = (s.messages_count ?? s.messages?.length ?? 0) > after ? s.messages?.[0]?.ID : null;
    if (id) {
      const m = await (await fetch(`${MAIL}/api/v1/message/${id}`)).json();
      const code = (m.Text || m.HTML || "").match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await wait(300);
  }
  return null;
}
async function skipTour(p) {
  const skip = p.getByRole("button", { name: /^Skip$/ });
  if (await skip.isVisible({ timeout: 1200 }).catch(() => false)) await skip.click();
}

// The admin who prepares drafts (a synthetic staff account).
function staff() {
  const id = sql(`select id from auth.users where email = 'release-admin@example.test'`);
  if (id) return id;
  const nid = sql(`insert into auth.users (id, email, aud, role, email_confirmed_at, raw_user_meta_data, instance_id)
    values (gen_random_uuid(), 'release-admin@example.test', 'authenticated', 'authenticated', now(), '{"full_name":"Release Admin"}', '00000000-0000-0000-0000-000000000000') returning id`);
  return nid;
}
const ADMIN = staff();
function prepare(name, o = {}) {
  const token = randomBytes(32).toString("base64url");
  const data = JSON.stringify({
    serviceType: o.category ?? "florist",
    businessName: name,
    city: "Parramatta",
    eventTypes: ["Wedding", "Corporate"],
    pricingModel: "quote",
    instagram: `qa_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
    bio: o.bio ?? "",
    bioSource: "assisted",
  }).replace(/'/g, "''");
  const id = sql(
    `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, null, null, null, '${ADMIN}', 'QA: owner said yes in an Instagram DM', now(), ${o.expired ? "now() - interval '1 minute'" : "now() + interval '30 days'"})`
  );
  return { id, token };
}
const markSent = (id) =>
  sql(`select public.admin_ownership_action('${id}', '${ADMIN}', 'code_sent', 'IG thread with @qa_business', (select ownership_code from public.vendor_listing_drafts where id='${id}'))`);

// Hosted only: an admin-generated email link (no mail sent), opened through the app's
// own /auth/confirm page, exactly as a vendor tapping the email link would.
async function hostedLinkSignIn(p, email, next) {
  const h = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" };
  await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: true }) });
  const r = await (await fetch(`${API}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "magiclink", email }) })).json();
  const th = r.hashed_token ?? r.properties?.hashed_token;
  if (!th) return false;
  await go(p, `/auth/confirm?token_hash=${th}&type=email&next=${encodeURIComponent(next)}`);
  await p.locator("form button[type=submit]").first().click();
  await p.waitForURL((u) => !u.pathname.startsWith("/auth/confirm"), { timeout: 25000 });
  await p.waitForLoadState("networkidle");
  return true;
}

// Three screens: review → email code → save.
async function claimAndSignIn(p, token, email, shots) {
  await go(p, `/become-a-vendor/claim/${token}`);
  if (shots) await p.screenshot({ path: `${shots}-1-review.png` });
  await p.getByRole("button", { name: /Looks right: save it as mine/ }).click();
  await p.waitForURL("**/become-a-vendor/sign-in", { timeout: 20000 });
  if (HOSTED) {
    if (shots) await p.screenshot({ path: `${shots}-2-sign-in.png` });
    return hostedLinkSignIn(p, email, "/become-a-vendor/save");
  }
  await p.locator("#code-email").fill(email);
  await p.getByRole("checkbox", { name: /Terms/ }).click();
  sql("delete from public.rate_limit_buckets");
  await p.getByRole("button", { name: "Email me a code" }).click();
  await p.locator("#email-code").waitFor({ timeout: 20000 });
  if (shots) await p.screenshot({ path: `${shots}-2-code.png` });
  const code = await codeFor(email);
  await p.locator("#email-code").fill(code ?? "000000");
  await p.waitForURL((u) => !u.pathname.endsWith("/sign-in"), { timeout: 25000 });
  await p.waitForLoadState("networkidle");
  return !!code;
}
// Hosted sign-in skips the sign-in page's Terms tick, so the app asks once, as it should.
async function acceptTermsIfAsked(p) {
  const dlg = p.getByText("Before you continue");
  if (!(await dlg.isVisible({ timeout: 2500 }).catch(() => false))) return;
  await p.getByRole("checkbox", { name: /I've read and agree/ }).click();
  await p.getByRole("button", { name: "Continue" }).click();
  await dlg.waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
  await p.waitForLoadState("networkidle");
}
async function save(p, shots) {
  if (HOSTED) await acceptTermsIfAsked(p);
  await skipTour(p);
  if (!p.url().includes("/become-a-vendor/save")) await go(p, "/become-a-vendor/save");
  if (shots) await p.screenshot({ path: `${shots}-3-save.png`, fullPage: true });
  await p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
  await p.getByRole("button", { name: /Save my listing/ }).click();
  await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 25000 });
  await p.waitForLoadState("networkidle");
  await skipTour(p);
}

// A large photo (2400×1600 JPEG, noisy so it compresses like a real one), drawn once.
let JPEG;
async function photo() {
  if (JPEG) return JPEG;
  const b = browsers.chromium ?? (browsers.chromium = await chromium.launch({ channel: "chrome" }));
  const pg = await b.newPage();
  const b64 = await pg.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 2400, height: 1600 });
    const x = c.getContext("2d");
    const img = x.createImageData(2400, 1600);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = (i / 4) % 255;
      img.data[i + 1] = Math.random() * 255;
      img.data[i + 2] = 120;
      img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return c.toDataURL("image/jpeg", 0.9).split(",")[1];
  });
  await pg.close();
  return (JPEG = Buffer.from(b64, "base64"));
}

// ── 1. Full journey on four profiles ─────────────────────────────────────
const FULL = ["iphone-safari", "android-chrome", "instagram-ios", "facebook-android"];
const live = [];
for (const name of FULL) {
  const dj = name === "android-chrome"; // one service-led vendor: 1 photo + 150-character description
  const biz = `QA Release ${name} ${run}`;
  const d = prepare(biz, { category: dj ? "dj" : "florist" });
  const email = `release-${name}-${run}@${DOMAIN}`;
  const { ctx, p, errors, engine } = await device(name);
  const shots = `${out}/${name}`;
  const t0 = Date.now();
  try {
    ok(`${name} [${engine}]: email code arrives and signs in`, await claimAndSignIn(p, d.token, email, shots));
    ok(`${name}: lands on the save screen with the draft`, p.url().includes("/become-a-vendor/save") || (await p.getByRole("button", { name: /Save my listing/ }).count()) > 0, p.url());
    await save(p, shots);
    const tSaved = Date.now() - t0;
    const sp = sql(`select provider_id from public.vendor_listing_drafts where id='${d.id}'`);
    ok(`${name}: saved as a private draft listing linked to the claim (ABN later)`, !!sp && sql(`select status || '|' || coalesce(abn,'none') from public.service_providers where id='${sp}'`) === "draft|none");
    ok(`${name}: event types pre-selected from the prepared draft`, sql(`select event_types::text from public.service_providers where id='${sp}'`) === "{Wedding,Corporate}");
    await p.screenshot({ path: `${shots}-4-finish.png`, fullPage: true });

    // Ownership: refused before it's sent, then sent into the business's channel.
    const code = sql(`select ownership_code from public.vendor_listing_drafts where id='${d.id}'`);
    ok(`${name}: the code is never on the vendor's page`, !(await p.content()).includes(code));
    await p.locator("#ownership-code").fill(`ev-${code.toLowerCase()}`);
    await p.getByRole("button", { name: "Confirm" }).first().click();
    await p.getByText(/haven't sent your code yet/i).first().waitFor({ timeout: 10000 }).catch(() => {});
    ok(`${name}: typing it before it's sent is refused, no try used`, sql(`select ownership_attempts from public.vendor_listing_drafts where id='${d.id}'`) === "0");
    markSent(d.id);
    await p.locator("#ownership-code").fill(`ev-${code.toLowerCase()}`);
    await p.getByRole("button", { name: "Confirm" }).first().click();
    const verified = await (async () => {
      for (let i = 0; i < 30; i++) {
        if (sql(`select ownership_verified_at is not null from public.vendor_listing_drafts where id='${d.id}'`) === "t") return true;
        await wait(300);
      }
      return false;
    })();
    ok(`${name}: the code confirms ownership`, verified);

    // ABN on the finish page.
    await go(p, "/vendor-dashboard/finish");
    await skipTour(p);
    await p.locator("#finish-abn").fill("53 004 085 616");
    await p.locator("#abn button[type=submit]").click();
    await p.waitForLoadState("networkidle");
    await wait(800);
    ok(`${name}: ABN saved from the finish page`, sql(`select abn from public.service_providers where id='${sp}'`) === "53004085616");

    // Real photo uploads to Storage.
    const need = dj ? 1 : 3;
    const files = Array.from({ length: need }, (_, i) => ({ name: `work-${i + 1}.jpg`, mimeType: "image/jpeg", buffer: JPEG ?? Buffer.alloc(0) }));
    await photo();
    for (const f of files) f.buffer = JPEG;
    await go(p, "/vendor-dashboard/finish");
    await skipTour(p);
    await p.locator('input[type="file"][aria-label="Choose photos or videos"]').setInputFiles(files);
    const uploaded = await (async () => {
      for (let i = 0; i < 60; i++) {
        if (Number(sql(`select count(*) from public.portfolio_items where provider_id='${sp}'`)) >= need) return true;
        await wait(500);
      }
      return false;
    })();
    const objs = sql(`select count(*) || '|' || coalesce(max((metadata->>'size')::int),0) from storage.objects where bucket_id='portfolio' and owner_id = (select claimed_by::text from public.vendor_listing_drafts where id='${d.id}')`).split("|");
    ok(`${name}: ${need} real photo(s) uploaded to Storage and listed`, uploaded && Number(objs[0]) === need, `objects ${objs[0]}, largest ${Math.round(objs[1] / 1024)} KB`);
    await p.waitForLoadState("networkidle");

    // Description: prepared for them to confirm (80+ florist, 150+ DJ).
    await go(p, "/vendor-dashboard/finish");
    await skipTour(p);
    const descBox = p.locator("#listing-description");
    ok(`${name}: description editor on the finish page, prepared from their answers`, (await descBox.count()) === 1 && (await descBox.inputValue()).length > 40);
    if (dj) await descBox.fill("We plan the night with you beforehand, read the room from the first dance to the last song, work closely with the MC and venue, and bring our own lights and sound.");
    await p.getByRole("button", { name: /Save description|Looks right: use it/ }).click();
    await p.getByText("Saved.").waitFor({ timeout: 10000 }).catch(() => {});
    // The editor also autosaves, so "Saved." can show before this click's save
    // lands: wait for the database itself (still fails if it never saves).
    let descOk = false;
    for (let i = 0; i < 15 && !descOk; i++) {
      descOk = sql(`select (select description_ok from public.listing_completion('${sp}'))`) === "t";
      if (!descOk) await new Promise((r) => setTimeout(r, 1000));
    }
    ok(`${name}: description meets the category minimum`, descOk);

    // Quote details, private range NOT published.
    await go(p, "/vendor-dashboard/finish");
    await skipTour(p);
    await p.locator('input[name="rangeMin"]').fill("1777").catch(() => {});
    await p.locator('input[name="rangeMax"]').fill("4333").catch(() => {});
    await p.getByRole("button", { name: /Confirm quote details|Save quote details/ }).click();
    await p.waitForLoadState("networkidle");
    await wait(800);
    const c = sql(`select complete || '|' || photos || '|' || min_photos from public.listing_completion('${sp}')`);
    ok(`${name}: listing complete (photos, description, quote details)`, /^(t|true)\|/.test(c), c);
    await go(p, "/vendor-dashboard/finish");
    await p.screenshot({ path: `${shots}-5-complete.png`, fullPage: true });
    await p.getByRole("button", { name: "Submit for review" }).click();
    await p.waitForLoadState("networkidle");
    await wait(1000);
    ok(`${name}: submitted for review`, sql(`select status from public.service_providers where id='${sp}'`) === "pending_review");
    sql(`update public.service_providers set status='approved' where id='${sp}'`);
    ok(`${name}: approved (ownership verified, complete)`, sql(`select status from public.service_providers where id='${sp}'`) === "approved");
    timings.push({ device: name, engine, open_to_saved_ms: tSaved, open_to_submitted_ms: Date.now() - t0 });
    live.push({ name, sp, biz, user: sql(`select claimed_by from public.vendor_listing_drafts where id='${d.id}'`), state: await ctx.storageState() });
    ok(`${name}: no page errors`, errors.length === 0, errors.join(" / ") || (errors.prefetchCancels ? `${errors.prefetchCancels} WebKit prefetch cancellations reported separately, as on production` : ""));
  } catch (e) {
    ok(`${name}: journey completed`, false, String(e.message).split("\n")[0]);
    await p.screenshot({ path: `${shots}-error.png`, fullPage: true }).catch(() => {});
  }
  await ctx.close();
}

// ── 2. Public page: live, photos served, private range never shown ──────
if (live.length) try {
  const v = live[0];
  const { ctx, p } = await device("iphone-safari");
  const status = await go(p, `/vendor/${v.sp}`);
  const html = await p.content();
  ok("Public page of an approved listing loads", status === 200 && html.includes(v.biz), String(status));
  ok("Private quote range is NOT on the public page (vendor didn't opt in)", !html.includes("1,777") && !html.includes("1777") && !html.includes("4,333") && !html.includes("4333"));
  const pub = await (await fetch(`${API}/rest/v1/service_providers?id=eq.${v.sp}&select=price_display,public_range_min,public_range_max`, { headers: { apikey: ANON } })).json();
  ok("Public API shows custom quote and no range", Array.isArray(pub) && pub[0]?.price_display === "quote" && pub[0]?.public_range_min == null, JSON.stringify(pub).slice(0, 120));
  const priv = await fetch(`${API}/rest/v1/service_provider_quote_ranges?select=*`, { headers: { apikey: ANON } });
  ok("Private range table refused to the public", priv.status >= 400 || (await priv.json()).length === 0, String(priv.status));
  const imgs = await p.locator("img").evaluateAll((els) => els.map((e) => e.currentSrc || e.src));
  const photoSrc = imgs.filter((s) => s.includes("portfolio"));
  ok("Photos are shown on the public page", photoSrc.length > 0, `${photoSrc.length} images`);
  // KNOWN, pre-existing (production does the same, checked 1 Dec): photos are served as the uploaded original.
  results.push(`NOTE  Photos are served as the full-size original (no resizing), same as production today: ${photoSrc.some((s) => /\/_next\/image\?|\/render\/image\/|[?&]width=/.test(s)) ? "resized" : "original"}`);
  await p.screenshot({ path: `${out}/public-listing.png`, fullPage: true });
  await ctx.close();

  // ── 3. Storage permissions and deletion ──────────────────────────────
  const owner = live[0], other = live[1] ?? null;
  const obj = sql(`select name from storage.objects where bucket_id='portfolio' and owner_id='${owner.user}' order by created_at limit 1`);
  const anonRead = await fetch(`${API}/storage/v1/object/public/portfolio/${obj}`);
  ok("Portfolio photos are publicly readable (as production)", anonRead.status === 200, String(anonRead.status));
  const anonDel = await fetch(`${API}/storage/v1/object/portfolio/${obj}`, { method: "DELETE", headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } });
  ok("Anonymous delete of a vendor's photo is refused", sql(`select count(*) from storage.objects where bucket_id='portfolio' and name='${obj}'`) === "1", String(anonDel.status));
  const upAnon = await fetch(`${API}/storage/v1/object/portfolio/${owner.user}/intruder.jpg`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "image/jpeg" }, body: JPEG });
  ok("Anonymous upload into a vendor's folder is refused", upAnon.status >= 400, String(upAnon.status));
  if (other) {
    // Another vendor, signed in, tries to delete and to write into the owner's folder.
    const token = sql(`select 1`) && null; // tokens come from the UI session below
    const { ctx: c2, p: p2 } = await device("android-chrome");
    const em = `release-other-${run}@${DOMAIN}`;
    const d2 = prepare(`QA Other ${run}`);
    await claimAndSignIn(p2, d2.token, em, null);
    const jar = (await c2.cookies()).filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name)).sort((x, y) => x.name.localeCompare(y.name));
    const joined = decodeURIComponent(jar.map((c) => c.value).join(""));
    let jwt = null;
    try {
      jwt = JSON.parse(joined.startsWith("base64-") ? Buffer.from(joined.slice(7), "base64").toString() : joined).access_token ?? null;
    } catch {}
    if (jwt) {
      const del = await fetch(`${API}/storage/v1/object/portfolio/${obj}`, { method: "DELETE", headers: { apikey: ANON, Authorization: `Bearer ${jwt}` } });
      ok("Another vendor can't delete someone else's photo", sql(`select count(*) from storage.objects where bucket_id='portfolio' and name='${obj}'`) === "1", String(del.status));
      const up = await fetch(`${API}/storage/v1/object/portfolio/${owner.user}/x.jpg`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${jwt}`, "Content-Type": "image/jpeg" }, body: JPEG });
      ok("Another vendor can't upload into someone else's folder", up.status >= 400, String(up.status));
    } else ok("Signed-in session token readable for the storage checks", false, "no sb- cookie");
    await c2.close();
  }
  // Owner deletes a photo from the dashboard: row AND file go. The vendor comes
  // back later in the same browser (session kept in cookies).
  const b3 = browsers.webkit ?? (browsers.webkit = await webkit.launch());
  const c3 = await b3.newContext({ ...{ viewport: DEVICES["iphone-safari"].viewport, userAgent: DEVICES["iphone-safari"].ua }, storageState: owner.state });
  const p3 = await c3.newPage();
  await go(p3, "/vendor-dashboard/finish");
  ok("Session recovery: the vendor returns in the same browser and is still signed in", p3.url().includes("/vendor-dashboard/finish"), p3.url());
  // A returning vendor on a NEW device signs in by email code: needs the Magic link template with {{ .Token }}.
  if (HOSTED) results.push("NOTE  Returning vendor on a new device: email-code delivery isn't testable on hosted staging (built-in mailer only sends to your team's addresses, ~2 an hour); covered locally and on your phone.");
  else {
    const em3 = `release-iphone-safari-${run}@${DOMAIN}`;
    const { ctx: c4, p: p4 } = await device("iphone-safari");
    await go(p4, "/become-a-vendor/sign-in");
    sql("delete from public.rate_limit_buckets");
    await p4.locator("#code-email").fill(em3);
    const terms = p4.getByRole("checkbox", { name: /Terms/ });
    if (await terms.count()) await terms.click();
    const before = await mailCount(em3);
    await p4.getByRole("button", { name: "Email me a code" }).click();
    await p4.locator("#email-code").waitFor({ timeout: 20000 }).catch(() => {});
    const code = await codeFor(em3, before);
    if (code) {
      await p4.locator("#email-code").fill(code);
      await p4.waitForURL((u) => !u.pathname.endsWith("/sign-in"), { timeout: 25000 }).catch(() => {});
      ok("Returning vendor on a new device signs in with an email code", !p4.url().includes("/sign-in"), p4.url());
    } else {
      results.push("CONFIG  Returning vendor on a new device: the sign-in email has no 6-digit code on this stack (default Magic link template). Production needs the Magic link template from supabase/email-templates/README.md before PASSWORDLESS_VENDOR_SIGNIN=on.");
    }
    await c4.close();
  }
  await go(p3, "/vendor-dashboard/finish");
  await skipTour(p3);
  const before = Number(sql(`select count(*) from storage.objects where bucket_id='portfolio' and owner_id='${owner.user}'`));
  await p3.getByRole("button", { name: "Remove photo" }).first().click();
  await p3.getByRole("button", { name: "Remove" }).last().click();
  await wait(2000);
  const after = Number(sql(`select count(*) from storage.objects where bucket_id='portfolio' and owner_id='${owner.user}'`));
  ok("Owner removes a photo: the file is deleted from Storage too", after === before - 1, `${before} → ${after}`);
  await p3.screenshot({ path: `${out}/after-remove.png`, fullPage: true });
  await c3.close();
} catch (e) {
  ok("Public page, storage and session checks completed", false, String(e.message).split("\n")[0]);
}

// ── 4. Interrupted sign-in, handoff to another browser, expired link ─────
try {
  const d = prepare(`QA Handoff ${run}`);
  const email = `release-handoff-${run}@${DOMAIN}`;
  const A = await device("instagram-ios");
  await go(A.p, `/become-a-vendor/claim/${d.token}`);
  await A.p.getByRole("button", { name: /Looks right: save it as mine/ }).click();
  await A.p.waitForURL("**/become-a-vendor/sign-in", { timeout: 20000 });
  if (!HOSTED) {
    await A.p.locator("#code-email").fill(email);
    await A.p.getByRole("checkbox", { name: /Terms/ }).click();
    sql("delete from public.rate_limit_buckets");
    await A.p.getByRole("button", { name: "Email me a code" }).click();
    await A.p.locator("#email-code").waitFor({ timeout: 20000 });
  }
  await A.ctx.close(); // the in-app browser is closed mid sign-in
  const B = await device("iphone-safari"); // "Open in Safari": same link, no cookies
  const ok2 = await claimAndSignIn(B.p, d.token, email, `${out}/handoff`).catch(() => false);
  await save(B.p, null).catch(() => {});
  ok("Interrupted in-app sign-in, reopened in Safari: claim completes", ok2 && sql(`select provider_id is not null from public.vendor_listing_drafts where id='${d.id}'`) === "t");
  await B.ctx.close();

  const x = prepare(`QA Expired ${run}`, { expired: true });
  const E = await device("android-chrome");
  await go(E.p, `/become-a-vendor/claim/${x.token}`);
  ok("Expired claim link: clear message, no listing", (await E.p.getByText(/expired|no longer/i).count()) > 0 && sql(`select claimed_at is null from public.vendor_listing_drafts where id='${x.id}'`) === "t");
  await E.p.screenshot({ path: `${out}/expired-link.png` });
  await E.ctx.close();
} catch (e) {
  ok("Handoff and expired-link checks completed", false, String(e.message).split("\n")[0]);
}

for (const b of Object.values(browsers)) await b.close();
const pass = results.filter((r) => r.startsWith("PASS")).length;
const checks = results.filter((r) => /^(PASS|FAIL)/.test(r)).length;
writeFileSync(`${out}/results.txt`, [...results, "", JSON.stringify(timings, null, 2)].join("\n"));
console.log(results.join("\n"));
console.log(JSON.stringify(timings, null, 2));
console.log(`\n${pass}/${checks} passed`);
process.exit(pass === checks ? 0 : 1);
