// 2 Dec onboarding-friction fixes on HOSTED STAGING (a Vercel preview with
// CLAIM_FIRST=pilot + LISTING_QUOTE_PROFILE=on on evntly-staging). Synthetic
// vendors only; same helpers and safety checks as claim-first-hosted.mjs.
//   node tests/e2e/real-supabase/friction-hosted.mjs <shots dir> <preview URL>
//   env: PLAYWRIGHT_CORE, QA_DB_URL (staging only), QA_SERVICE_ROLE_KEY, VERCEL_BYPASS_SECRET
//
// A. A custom-quote draft prepared WITH quote details: after the owner claims,
//    the listing's quote profile holds exactly what we prepared, reply time is
//    left to them, and the finish page shows their services (not suggestions).
// B. A draft prepared without them behaves as before (nothing copied).
// C. "I use a different email" on the claim page (Facebook in-app browser):
//    logged once as a request, emailed to staff, nothing revoked or changed.
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_CORE);
const out = process.argv[2] ?? "friction-hosted";
const BASE = process.argv[3];
const API = "https://ksrsjavkfulhznjhexqj.supabase.co";
const KEY = process.env.QA_SERVICE_ROLE_KEY;
const BYPASS = process.env.VERCEL_BYPASS_SECRET;
if (!BASE || !process.env.QA_DB_URL?.includes("postgres.ksrsjavkfulhznjhexqj:")) throw new Error("staging only");
mkdirSync(out, { recursive: true });

const sql = (q) =>
  execSync(`docker exec -i -e QA_DB_URL supabase_db_evntly-qa sh -c 'psql "$QA_DB_URL" -qAt -F "|" -v ON_ERROR_STOP=1'`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const run = randomBytes(3).toString("hex");
const h = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const DEVICES = {
  "iphone-safari": { engine: webkit, viewport: { width: 390, height: 844 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" },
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
async function device(name) {
  const d = DEVICES[name];
  const key = d.engine === webkit ? "webkit" : "chromium";
  browsers[key] ??= await d.engine.launch(d.engine === chromium ? { channel: "chrome" } : {});
  const ctx = await browsers[key].newContext({ viewport: d.viewport, deviceScaleFactor: 2, isMobile: d.engine === chromium, hasTouch: true, userAgent: d.ua });
  const c = await vercelCookie();
  if (c) await ctx.addCookies([c]);
  await ctx.route("**/*", (r) => {
    const u = r.request().url();
    const ours = u.startsWith(BASE + "/");
    if (BYPASS && ours) return r.continue({ headers: { ...r.request().headers(), "x-vercel-protection-bypass": BYPASS } });
    return ours || u.startsWith(API + "/") ? r.continue() : r.abort();
  });
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  return { ctx, p: await ctx.newPage() };
}
const go = async (p, path) => (await p.goto(BASE + path, { waitUntil: "networkidle" }))?.status();
const ADMIN = sql(`select id from auth.users where email = 'release-admin@example.test'`);
if (!ADMIN) throw new Error("run claim-first-hosted.mjs once first (creates the synthetic admin)");

function prepare(name, email, extra = {}) {
  const token = randomBytes(32).toString("base64url");
  const data = JSON.stringify({
    serviceType: "photographer",
    businessName: name,
    city: "Parramatta",
    eventTypes: ["Wedding", "Engagement"],
    pricingModel: "quote",
    instagram: `qa_fr_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
    bio: "Relaxed, unposed wedding, engagement and portrait photography across Sydney. Honest photos, no stiff posing.",
    bioSource: "assisted",
    ...extra,
  }).replace(/'/g, "''");
  const id = sql(
    `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, '${email}', 'owner_provided', null, '${ADMIN}', 'QA: owner said yes in a Messenger chat', now(), now() + interval '14 days')`
  );
  sql(`update public.vendor_listing_drafts set campaign = 'claim-first-pilot' where id = '${id}'`);
  return { id, token };
}
async function signIn(p, email, next) {
  await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: false }) });
  const r = await (await fetch(`${API}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "magiclink", email }) })).json();
  await go(p, `/auth/confirm?token_hash=${r.hashed_token ?? r.properties?.hashed_token}&type=email&next=${encodeURIComponent(next)}`);
  await p.getByRole("button", { name: /Continue/ }).first().click({ noWaitAfter: true });
  await p.waitForURL((u) => !u.pathname.startsWith("/auth/confirm"), { timeout: 30000 });
  await p.waitForLoadState("networkidle");
}
async function claim(p) {
  await p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
  await p.getByRole("button", { name: "Claim my profile" }).click();
  await p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 });
}
const providerOf = (draftId) => sql(`select provider_id from public.vendor_listing_drafts where id = '${draftId}'`);

// A. Prepared quote details carried into the listing.
await (async () => {
  const email = `fr-quote-${run}@example.com`;
  const services = ["Wedding photography", "Engagement shoots", "Portraits", "Music videos"];
  const needs = "Date, venue and hours of coverage";
  const d = prepare(`FR Quote ${run}`, email, { quoteServices: services, quoteNeeds: needs });
  const { ctx, p } = await device("iphone-safari");
  try {
    await go(p, `/become-a-vendor/claim/${d.token}`);
    await signIn(p, email, `/become-a-vendor/claim/${d.token}`);
    const t0 = Date.now();
    await claim(p);
    ok("A: claimed and saved (iPhone Safari)", true, `${((Date.now() - t0) / 1000).toFixed(1)} s from tick to saved`);
    const sp = providerOf(d.id);
    const row = sql(`select array_to_string(quote_services, ';') || '|' || coalesce(quote_needs, '') || '|' || coalesce(quote_reply_hours::text, 'null') || '|' || pricing_model from public.service_providers where id = '${sp}'`);
    const [svc, nd, hrs, pm] = row.split("|");
    // save_quote_profile stores them de-duplicated in alphabetical order.
    ok("A: the listing's quote services are exactly the ones we prepared", svc === [...services].sort().join(";"), svc);
    ok("A: what they need to quote is copied", nd === needs, nd);
    ok("A: reply time is left for the owner to choose", hrs === "null", hrs);
    ok("A: the listing is quote-priced, with no package and no price invented", pm === "quote" && sql(`select count(*) from public.vendor_packages where provider_id = '${sp}'`) === "0" && sql(`select coalesce(price_from::text, 'none') from public.service_providers where id = '${sp}'`) === "none");
    await p.getByText("Finish my profile", { exact: true }).click();
    await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 30000 });
    await p.locator("#quote").scrollIntoViewIfNeeded().catch(() => {});
    await p.screenshot({ path: `${out}/after-A-finish-quote-prefilled.png`, fullPage: true });
    const quoteText = (await p.locator("#quote").innerText().catch(() => "")) || "";
    ok("A: the finish page shows their own services, not generic suggestions", quoteText.includes("Music videos"), quoteText.slice(0, 80).replace(/\n/g, " "));
    // The owner confirms (picks a reply time if asked) and the quote profile is complete: no package needed.
    const replySelect = p.locator("#quote select").first();
    if (await replySelect.count()) await replySelect.selectOption({ index: 1 }).catch(() => {});
    await p.getByRole("button", { name: /Confirm quote details|Save quote details/ }).click();
    await p.locator("form", { hasText: "How customers see your price" }).getByRole("status").waitFor({ timeout: 20000 }).catch(() => {});
    const complete = sql(`select public.quote_profile_complete(quote_services, quote_needs, quote_reply_hours)::text || '|' || coalesce(quote_reply_hours::text, 'null') from public.service_providers where id = '${sp}'`);
    ok("A: one confirm completes the quote profile (no priced package needed)", complete.startsWith("true|"), complete);
    await go(p, "/vendor-dashboard/finish");
    await p.screenshot({ path: `${out}/after-A-finish-quote-done.png`, fullPage: true });
  } catch (e) {
    ok("A: prepared quote details scenario completed", false, String(e.message).split("\n")[0]);
    await p.screenshot({ path: `${out}/A-error.png`, fullPage: true }).catch(() => {});
  } finally {
    await ctx.close();
  }
})();

// B. Without prepared quote details: unchanged behaviour.
await (async () => {
  const email = `fr-plain-${run}@example.com`;
  const d = prepare(`FR Plain ${run}`, email);
  const { ctx, p } = await device("iphone-safari");
  try {
    await go(p, `/become-a-vendor/claim/${d.token}`);
    await signIn(p, email, `/become-a-vendor/claim/${d.token}`);
    await claim(p);
    const sp = providerOf(d.id);
    const row = sql(`select coalesce(array_length(quote_services, 1), 0)::text || '|' || coalesce(quote_needs, '') from public.service_providers where id = '${sp}'`);
    ok("B: a draft without quote details copies nothing (as before)", row === "0|", row);
  } catch (e) {
    ok("B: plain draft scenario completed", false, String(e.message).split("\n")[0]);
  } finally {
    await ctx.close();
  }
})();

// C. "I use a different email" from the Facebook in-app browser.
await (async () => {
  const email = `fr-email-${run}@example.com`;
  const d = prepare(`FR Email ${run}`, email);
  const { ctx, p } = await device("facebook-android");
  try {
    await go(p, `/become-a-vendor/claim/${d.token}`);
    await p.screenshot({ path: `${out}/after-C-1-claim-page.png`, fullPage: true });
    await p.getByRole("button", { name: /wrong email, or something/ }).click();
    await p.screenshot({ path: `${out}/after-C-2-options.png`, fullPage: false });
    await p.getByRole("button", { name: "I use a different email" }).click();
    await p.getByText("we never change it from this page", { exact: false }).waitFor({ timeout: 20000 });
    await p.screenshot({ path: `${out}/after-C-3-confirmation.png`, fullPage: false });
    const ev = () => sql(`select count(*) from public.vendor_listing_draft_events where draft_id = '${d.id}' and action = 'link_requested' and note like 'Owner asks to use a different email%'`);
    ok("C: logged as a request for staff", ev() === "1");
    const row = sql(`select (revoked_at is null)::text || '|' || email || '|' || (claimed_at is null)::text from public.vendor_listing_drafts where id = '${d.id}'`);
    ok("C: nothing revoked, the email unchanged, the link still claimable", row === `true|${email}|true`, row);
    ok("C: not counted as a decline", sql(`select count(*) from public.funnel_events where event = 'claim_declined' and detail = 'wrong_email' and created_at > now() - interval '5 minutes'`) === "0");
    // Pressing it again the same day doesn't log (or email the team) twice.
    await go(p, `/become-a-vendor/claim/${d.token}`);
    await p.getByRole("button", { name: /wrong email, or something/ }).click();
    await p.getByRole("button", { name: "I use a different email" }).click();
    await p.getByText("we never change it from this page", { exact: false }).waitFor({ timeout: 20000 });
    ok("C: a second press the same day isn't logged again", ev() === "1", ev());
    // The genuine owner can still claim with the original link afterwards.
    ok("C: claim button still offered", (await p.getByRole("button", { name: "Claim my profile" }).count()) > 0 || (await go(p, `/become-a-vendor/claim/${d.token}`), (await p.getByRole("button", { name: "Claim my profile" }).count()) > 0));
  } catch (e) {
    ok("C: different-email scenario completed", false, String(e.message).split("\n")[0]);
    await p.screenshot({ path: `${out}/C-error.png`, fullPage: true }).catch(() => {});
  } finally {
    await ctx.close();
  }
})();

for (const b of Object.values(browsers)) await b.close();
const passed = results.filter((r) => r.startsWith("PASS")).length;
const report = [...results, "", `${passed}/${results.length} passed`].join("\n");
writeFileSync(`${out}/results.txt`, report);
console.log(report);
