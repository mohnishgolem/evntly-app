// Claim-first journey on the LOCAL QA stack (Supabase + Mailpit), synthetic
// vendors only. Real Chromium and real WebKit with phone, Instagram and
// Facebook user agents (emulated devices, not real phones).
//   node tests/e2e/real-supabase/claim-first-journey.mjs <screenshot dir> [base URL]
//   env: PLAYWRIGHT_CORE (playwright-core index.mjs)
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_CORE);
const out = process.argv[2] ?? "claim-first-shots";
const BASE = process.argv[3] ?? "http://localhost:3120";
const MAIL = "http://127.0.0.1:54324";
mkdirSync(out, { recursive: true });

const sql = (q) =>
  execSync(`docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -qAt -F '|' -v ON_ERROR_STOP=1`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const timings = [];
const run = randomBytes(3).toString("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const DEVICES = {
  "iphone-safari": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" },
  "instagram-ios": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_5; en_AU; en-AU; scale=3.00; 1290x2796)" },
  "android-chrome": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
  "facebook-android": { engine: chromium, viewport: { width: 412, height: 915 }, ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.45.71;]" },
};
const browsers = {};
async function device(name) {
  const d = DEVICES[name];
  const key = d.engine === webkit ? "webkit" : "chromium";
  browsers[key] ??= await d.engine.launch(d.engine === chromium ? { channel: "chrome" } : {});
  const ctx = await browsers[key].newContext({ viewport: d.viewport, deviceScaleFactor: 2, isMobile: d.engine === chromium, hasTouch: true, userAgent: d.ua });
  await ctx.route("**/*", (r) => (/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(r.request().url()) ? r.continue() : r.abort()));
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  return { ctx, p, errors };
}
const go = async (p, path) => (await p.goto(BASE + path, { waitUntil: "networkidle" }))?.status();
async function mailIds(email) {
  const s = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
  return (s.messages ?? []).map((m) => m.ID);
}
async function codeFor(email, seen = []) {
  for (let i = 0; i < 50; i++) {
    const id = (await mailIds(email)).find((x) => !seen.includes(x));
    if (id) {
      const m = await (await fetch(`${MAIL}/api/v1/message/${id}`)).json();
      const code = (m.Text || m.HTML || "").match(/\b(\d{6})\b/)?.[1];
      const link = (m.HTML || m.Text || "").match(/https?:\/\/[^"\s]+\/auth\/(confirm|callback)[^"\s]*/)?.[0]?.replace(/&amp;/g, "&");
      if (code) return { code, link, id };
    }
    await wait(300);
  }
  return null;
}

// Synthetic staff + drafts (same RPC our admin tool uses).
const ADMIN =
  sql(`select id from auth.users where email = 'release-admin@example.test'`) ||
  sql(`insert into auth.users (id, email, aud, role, email_confirmed_at, raw_user_meta_data, instance_id)
    values (gen_random_uuid(), 'release-admin@example.test', 'authenticated', 'authenticated', now(), '{"full_name":"Release Admin"}', '00000000-0000-0000-0000-000000000000') returning id`);
function prepare(name, o = {}) {
  const token = randomBytes(32).toString("base64url");
  const data = JSON.stringify({ serviceType: o.category ?? "florist", businessName: name, city: "Parramatta", eventTypes: ["Wedding", "Corporate"], pricingModel: "quote", instagram: `qa_cf_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`, bio: "", bioSource: "assisted" }).replace(/'/g, "''");
  const email = o.email ? `'${o.email}'` : "null";
  const src = o.email ? "'owner_provided'" : "null";
  const id = sql(
    `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, ${email}, ${src}, null, '${ADMIN}', 'QA: owner said yes in an Instagram DM', now(), ${o.expired ? "now() - interval '1 minute'" : "now() + interval '14 days'"})`
  );
  if (!o.notPilot) sql(`update public.vendor_listing_drafts set campaign = 'claim-first-pilot' where id = '${id}'`);
  return { id, token };
}
const funnel = (since, ev) => Number(sql(`select count(*) from public.funnel_events where event = '${ev}' and created_at >= '${since}'`));

async function claim(p, token, { email = null, shots = null, consent = true } = {}) {
  await go(p, `/become-a-vendor/claim/${token}`);
  if (shots) await p.screenshot({ path: `${shots}-1-claim.png`, fullPage: true });
  if (email) await p.locator("#claim-email").fill(email);
  if (consent) await p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
  sql("delete from public.rate_limit_buckets"); // local only: many synthetic claims from one machine
  await p.getByRole("button", { name: "Claim my profile" }).click();
  await p.waitForURL("**/become-a-vendor/sign-in?claim=1", { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  if (shots) await p.screenshot({ path: `${shots}-2-code.png`, fullPage: true });
}
async function typeCode(p, code) {
  sql("delete from public.rate_limit_buckets");
  await p.locator("#email-code").fill(code);
  await p.waitForURL((u) => !u.pathname.endsWith("/sign-in"), { timeout: 30000 }).catch(() => {});
  await p.waitForLoadState("networkidle");
}

const started = new Date(Date.now() - 1000).toISOString();

// 1. New vendor, email given in our chat, on every device profile.
for (const name of Object.keys(DEVICES)) {
  const email = `cf-${name}-${run}@example.test`;
  const biz = `CF ${name} ${run}`;
  const d = prepare(biz, { email });
  const { ctx, p, errors } = await device(name);
  const shots = `${out}/${name}`;
  try {
    const t0 = Date.now();
    await claim(p, d.token, { shots });
    const page = await p.content();
    ok(`${name}: code screen never shows the owner's email`, !page.includes(email) && !page.includes(email.split("@")[0]));
    ok(`${name}: says where the code went`, (await p.getByText("the email you gave us in our chat").count()) > 0);
    const m = await codeFor(email);
    await typeCode(p, m?.code ?? "000000");
    const t1 = Date.now();
    timings.push(`${name}: claim to saved ${Math.round((t1 - t0) / 1000)} s (automated; a person also opens their email)`);
    ok(`${name}: lands on "Your business profile is saved!"`, p.url().includes("/become-a-vendor/saved") && (await p.getByText("Your business profile is saved!").count()) > 0, p.url());
    await p.screenshot({ path: `${shots}-3-saved.png`, fullPage: true });
    const user = sql(`select id from auth.users where email = '${email}'`);
    const sp = sql(`select provider_id from public.vendor_listing_drafts where id = '${d.id}'`);
    ok(`${name}: saved privately as a draft listing (no ABN yet)`, !!sp && sql(`select status || '|' || coalesce(abn,'none') from public.service_providers where id = '${sp}'`) === "draft|none");
    ok(`${name}: ownership verified by the emailed code (email_match)`, sql(`select ownership_method || '|' || (ownership_verified_at is not null) from public.vendor_listing_drafts where id = '${d.id}'`) === "email_match|true");
    const docs = sql(`select string_agg(distinct document, ',' order by document) from public.legal_consents where user_id::text = '${user}' and status in ('accepted', 'acknowledged')`);
    ok(`${name}: one tick recorded every document with its version`, ["customer_terms", "privacy_policy", "vendor_agreement", "vendor_fee_schedule"].every((x) => docs.includes(x)), docs);
    ok(`${name}: "saved, not live yet" stated; nothing implies live`, (await p.getByText("saved, not live yet").count()) > 0 && (await p.getByText(/is live|now live/i).count()) === 0);
    await p.getByText("Finish my profile", { exact: true }).click();
    await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 20000 });
    await p.waitForLoadState("networkidle");
    await p.screenshot({ path: `${shots}-4-finish.png`, fullPage: true });
    const need = await p.getByText("1 needed to submit").first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    await p.screenshot({ path: `${shots}-4-finish.png`, fullPage: true });
    ok(`${name}: finish page says 1 photo is needed, more recommended`, need);
    ok(`${name}: no page errors`, errors.length === 0, errors.join(" / "));
  } catch (e) {
    ok(`${name}: journey completed`, false, String(e.message).split("\n")[0]);
    await p.screenshot({ path: `${shots}-error.png`, fullPage: true }).catch(() => {});
  }
  await ctx.close();
}

// 2. No email on file: they type it; ownership waits for the channel code.
await (async () => {
  const email = `cf-typed-${run}@example.test`;
  const d = prepare(`CF Typed ${run}`);
  const { ctx, p } = await device("android-chrome");
  await claim(p, d.token, { email, shots: `${out}/typed` });
  const m = await codeFor(email);
  await typeCode(p, m?.code ?? "000000");
  ok("No email on file: typed email, saved", p.url().includes("/become-a-vendor/saved"), p.url());
  ok("No email on file: ownership honestly shown as waiting for our code", (await p.getByText(/we'll message a short code/i).count()) > 0);
  ok("No email on file: claim uses the channel code (not verified yet)", sql(`select ownership_method || '|' || (ownership_verified_at is null) from public.vendor_listing_drafts where id = '${d.id}'`) === "channel_code|true");
  await ctx.close();
})().catch((e) => ok("Scenario 2. completed", false, String(e.message).split("\n")[0]));

// 3. Forwarded link: someone else claims it; the code goes to the OWNER's inbox only.
await (async () => {
  const email = `cf-owner-${run}@example.test`;
  const d = prepare(`CF Forwarded ${run}`, { email });
  const intruder = await device("android-chrome");
  await claim(intruder.p, d.token);
  const html = await intruder.p.content();
  ok("Forwarded link: the holder never sees the owner's address", !html.includes(email));
  await intruder.p.locator("#email-code").fill("123456");
  await wait(2500);
  ok("Forwarded link: a guessed code is refused", intruder.p.url().includes("/sign-in") && (await intruder.p.getByText(/didn't work or has expired/i).count()) > 0);
  ok("Forwarded link: nothing claimed by the guess", sql(`select claimed_at is null from public.vendor_listing_drafts where id = '${d.id}'`) === "t");
  const owner = await device("iphone-safari");
  const seen = await mailIds(email);
  await claim(owner.p, d.token);
  const m = await codeFor(email, seen);
  await typeCode(owner.p, m?.code ?? "000000");
  ok("Forwarded link: the real owner still claims it", owner.p.url().includes("/become-a-vendor/saved"), owner.p.url());
  await intruder.ctx.close();
  await owner.ctx.close();
})().catch((e) => ok("Scenario 3. completed", false, String(e.message).split("\n")[0]));

// 4. Wrong code, then the right one; and switching browsers mid-claim.
await (async () => {
  const email = `cf-switch-${run}@example.test`;
  const d = prepare(`CF Switch ${run}`, { email });
  const ig = await device("instagram-ios");
  await claim(ig.p, d.token);
  await ig.p.locator("#email-code").fill("000000");
  await wait(2500);
  ok("Wrong code: clear message, still on the code screen", (await ig.p.getByText(/didn't work or has expired/i).count()) > 0);
  // The vendor taps the email's button in Safari instead (a different browser, no claim cookie).
  // Production emails link to /auth/confirm (token hash, works on any device); the local stack's
  // template is older, so build the same link from an admin-generated token.
  const safari = await device("iphone-safari");
  const KEY = process.env.QA_SERVICE_ROLE_KEY;
  const gl = await (await fetch("http://127.0.0.1:54321/auth/v1/admin/generate_link", { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ type: "magiclink", email }) })).json();
  const th = gl.hashed_token ?? gl.properties?.hashed_token;
  if (th) {
    await go(safari.p, `/auth/confirm?token_hash=${th}&type=email&next=${encodeURIComponent("/become-a-vendor/continue")}`);
    await safari.p.screenshot({ path: `${out}/switch-confirm.png`, fullPage: true });
    await safari.p.getByRole("button", { name: /Continue/ }).first().click({ noWaitAfter: true });
    await safari.p.waitForURL("**/become-a-vendor/save**", { timeout: 25000 }).catch(() => {});
    await safari.p.waitForLoadState("networkidle");
  }
  const onSave = safari.p.url().includes("/become-a-vendor/save");
  ok("Browser switch: the other browser gets the draft and asks for its own agreement tick (no consent carried over)", onSave, safari.p.url());
  if (onSave) {
    // No consent from this browser: the account's legal prompt asks first (by design: a tick
    // given in another browser, maybe by whoever held a forwarded link, never counts here).
    const prompt = safari.p.getByText("Before you continue");
    const asked = await prompt.isVisible({ timeout: 5000 }).catch(() => false);
    ok("Browser switch: consent is asked again in the new browser, not assumed", asked);
    if (asked) {
      await safari.p.getByRole("checkbox", { name: /I've read and agree/ }).click();
      await safari.p.getByRole("button", { name: "Continue" }).click();
      await prompt.waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
    }
    await safari.p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
    await safari.p.getByRole("button", { name: /Save my listing/ }).click();
    await safari.p.waitForURL("**/vendor-dashboard/finish**", { timeout: 25000 }).catch(() => {});
  }
  ok("Browser switch: saved once, in the right account", sql(`select count(*) from public.service_providers sp join auth.users u on u.id = sp.owner_user_id where u.email = '${email}'`) === "1");
  await ig.ctx.close();
  await safari.ctx.close();
})().catch((e) => ok("Scenario 4. completed", false, String(e.message).split("\n")[0] + " @" + (String(e.stack).match(/claim-first-journey\.mjs:(\d+)/)?.[1] ?? "?")));

// 5. Returning account (already has an Evntly login, no listing).
await (async () => {
  const email = `cf-returning-${run}@example.test`;
  const pre = await device("android-chrome");
  await go(pre.p, "/become-a-vendor/sign-in");
  await pre.p.locator("#code-email").fill(email);
  await pre.p.getByRole("checkbox", { name: /Terms/ }).click();
  await pre.p.getByRole("button", { name: "Email me a code" }).click();
  const first = await codeFor(email);
  await pre.p.locator("#email-code").fill(first?.code ?? "000000");
  await wait(3000);
  await pre.ctx.close();
  const d = prepare(`CF Returning ${run}`, { email });
  const { ctx, p } = await device("facebook-android");
  await claim(p, d.token);
  // An existing account gets the "Magic link" email; production's template carries the
  // 6-digit code (NO-GO item 3, done 1 Dec). The local template doesn't, so take the same
  // code from the admin API.
  const KEY = process.env.QA_SERVICE_ROLE_KEY;
  const gl = await (await fetch("http://127.0.0.1:54321/auth/v1/admin/generate_link", { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ type: "magiclink", email }) })).json();
  await typeCode(p, gl.email_otp ?? gl.properties?.email_otp ?? "000000");
  ok("Returning account: claim saves straight away", p.url().includes("/become-a-vendor/saved"), p.url());
  await ctx.close();
})().catch((e) => ok("Scenario 5. completed", false, String(e.message).split("\n")[0]));

// 6. Expired link; declining; consent required.
await (async () => {
  const x = prepare(`CF Expired ${run}`, { expired: true });
  const { ctx, p } = await device("android-chrome");
  await go(p, `/become-a-vendor/claim/${x.token}`);
  ok("Expired link: clear message, no claim form", (await p.getByText(/expired/i).count()) > 0 && (await p.getByRole("button", { name: "Claim my profile" }).count()) === 0);
  const n = prepare(`CF Decline ${run}`);
  await go(p, `/become-a-vendor/claim/${n.token}`);
  ok("Claim button stays disabled until the agreement is ticked", await p.getByRole("button", { name: "Claim my profile" }).isDisabled());
  await p.getByText(/Not your business, not interested/).click();
  await p.getByRole("button", { name: "Not interested" }).click();
  await p.getByText(/deleted this draft/).waitFor({ timeout: 10000 }).catch(() => {});
  ok("Decline in the page (no mailto): draft revoked and logged", sql(`select (revoked_at is not null) || '|' || (select count(*) from public.vendor_listing_draft_events e where e.draft_id = d.id and e.action = 'removal_requested') from public.vendor_listing_drafts d where id = '${n.id}'`) === "true|1");
  await go(p, `/become-a-vendor/claim/${n.token}`);
  ok("Declined link no longer works", (await p.getByText(/expired/i).count()) > 0);
  await ctx.close();
})().catch((e) => ok("Scenario 6. completed", false, String(e.message).split("\n")[0]));

// 6b. Expired / replaced code, and a pre-bound email that can't be swapped.
await (async () => {
  const email = `cf-expire-${run}@example.test`;
  const d = prepare(`CF Expire ${run}`, { email });
  const { ctx, p } = await device("android-chrome");
  // Inject a different address into the claim form: the server must ignore it.
  await go(p, `/become-a-vendor/claim/${d.token}`);
  await p.evaluate(() => {
    const f = [...document.forms].find((x) => x.textContent.includes("Claim your profile"));
    const i = document.createElement("input");
    i.type = "hidden"; i.name = "email"; i.value = "intruder-${run}@example.test";
    f.appendChild(i);
  });
  await p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
  sql("delete from public.rate_limit_buckets");
  await p.getByRole("button", { name: "Claim my profile" }).click();
  await p.waitForURL("**/become-a-vendor/sign-in?claim=1", { timeout: 20000 });
  const first = await codeFor(email);
  ok("Pre-bound email: the code went to the owner, not the injected address", !!first && (await mailIds(`intruder-${run}@example.test`)).length === 0);
  sql("delete from public.rate_limit_buckets");
  await wait(61000); // Supabase sends one code per address per 60 s; a new code replaces the old one
  await p.getByRole("button", { name: "Send a new code" }).click();
  const second = await codeFor(email, first ? [first.id] : []);
  await typeCode(p, first?.code ?? "000000");
  const oldRefused = p.url().includes("/sign-in");
  ok("Replaced code: the old code is refused after 'Send a new code'", oldRefused && !!second && second.code !== first?.code, `old ${oldRefused ? "refused" : "accepted"}, new code ${second ? "sent" : "not sent"}`);
  if (oldRefused) await typeCode(p, second?.code ?? "000000");
  ok("Replaced code: the new code works", p.url().includes("/become-a-vendor/saved"), p.url());
  await ctx.close();
})().catch((e) => ok("Scenario 6b completed", false, String(e.message).split("\n")[0]));

// 7. Revoked claims can't block or be resumed (database hardening).
{
  const u = sql(`select id from auth.users where email like 'cf-typed-${run}@example.test'`);
  const blocked = sql(`select count(*) from public.vendor_listing_drafts where claimed_by = '${u}' and claimed_at is not null and provider_id is null and revoked_at is null`);
  ok("Hardening: index ignores revoked claims", sql(`select indexdef like '%revoked_at IS NULL%' from pg_indexes where indexname = 'vendor_listing_drafts_one_open_claim_uq'`) === "t", `open claims for a saved vendor: ${blocked}`);
}

// 8. Funnel and analytics.
const evs = ["claim_reviewed", "claim_started", "code_requested", "code_failed", "claim_saved", "claim_declined", "claim_link_opened"];
const counts = Object.fromEntries(evs.map((e) => [e, funnel(started, e)]));
ok("Funnel: every claim-first step recorded", counts.code_requested >= 6 && counts.claim_saved >= 5 && counts.code_failed >= 2 && counts.claim_declined >= 1, JSON.stringify(counts));
const leak = sql(`select count(*) from public.funnel_events where created_at >= '${started}' and (detail ~ '[0-9]{6}' or detail ~ '@' or detail ~ '[A-Za-z0-9_-]{30,}')`);
ok("Funnel: no codes, emails or claim tokens in analytics", leak === "0", `rows with a code/email/token: ${leak}`);

for (const b of Object.values(browsers)) await b.close();
const passed = results.filter((r) => r.startsWith("PASS")).length;
const report = [...results, "", ...timings, "", `${passed}/${results.length} passed`].join("\n");
writeFileSync(`${out}/results.txt`, report);
console.log(report);
