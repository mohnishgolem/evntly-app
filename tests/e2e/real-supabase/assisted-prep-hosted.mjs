// Phase 4a on HOSTED STAGING: a fully prepared draft (service areas, ABN
// candidate, packages without prices) claimed by a synthetic owner.
// Same helpers and staging-only guard as friction-hosted.mjs.
//   node tests/e2e/real-supabase/assisted-prep-hosted.mjs <shots dir> <preview URL>
//   env: PLAYWRIGHT_CORE, QA_DB_URL (staging only), QA_SERVICE_ROLE_KEY, VERCEL_BYPASS_SECRET, PHOTO
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const { webkit } = await import(process.env.PLAYWRIGHT_CORE);
const out = process.argv[2] ?? "assisted-prep-hosted";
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
const ADMIN = sql(`select id from auth.users where email = 'release-admin@example.test'`);

const browser = await webkit.launch();
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
});
const r = await fetch(BASE + "/robots.txt", { redirect: "manual", headers: { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } });
const jwt = (r.headers.get("set-cookie") ?? "").match(/_vercel_jwt=([^;]+)/)?.[1];
if (jwt) await ctx.addCookies([{ name: "_vercel_jwt", value: jwt, domain: new URL(BASE).hostname, path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
await ctx.route("**/*", (req) => {
  const u = req.request().url();
  if (u.startsWith(BASE + "/")) return req.continue({ headers: { ...req.request().headers(), "x-vercel-protection-bypass": BYPASS } });
  return u.startsWith(API + "/") ? req.continue() : req.abort();
});
await ctx.addInitScript(() => {
  document.cookie = "evntly_ad_consent=denied; path=/";
});
const p = await ctx.newPage();
const go = async (path) => (await p.goto(BASE + path, { waitUntil: "networkidle" }))?.status();

// A fixed-price photographer, fully prepared. 51 824 753 556 is a published test-valid ABN.
const email = `ap-${run}@example.com`;
const token = randomBytes(32).toString("base64url");
const data = JSON.stringify({
  serviceType: "photographer",
  businessName: `AP Studio ${run}`,
  city: "Parramatta",
  eventTypes: ["Wedding", "Engagement"],
  pricingModel: "from",
  basePrice: 1500,
  instagram: `qa_ap_${run}`,
  bio: "Relaxed wedding and engagement photography across Western Sydney. Natural, unposed photos and a calm day for couples and their families.",
  bioSource: "assisted",
  serviceAreas: ["Parramatta", "Penrith", "Hills District"],
  abnCandidate: { abn: "51824753556", entityName: "AP STUDIO PTY LTD", foundAt: "https://ap-studio.example/contact" },
  preparedPackages: [
    { name: "Wedding day", description: "From getting ready to the first dance.", includedHours: 8, inclusions: ["Online gallery", "Edited high-resolution photos"] },
    { name: "Engagement shoot", description: "", includedHours: 1, inclusions: ["30 edited photos"] },
  ],
}).replace(/'/g, "''");
const draftId = sql(
  `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, '${email}', 'owner_provided', null, '${ADMIN}', 'QA: owner said yes in a Messenger chat', now(), now() + interval '14 days')`
);
sql(`update public.vendor_listing_drafts set campaign = 'claim-first-pilot' where id = '${draftId}'`);

try {
  const t0 = Date.now();
  await go(`/become-a-vendor/claim/${token}`);
  await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: false }) });
  const link = await (await fetch(`${API}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "magiclink", email }) })).json();
  await go(`/auth/confirm?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email&next=${encodeURIComponent(`/become-a-vendor/claim/${token}`)}`);
  await p.getByRole("button", { name: /Continue/ }).first().click({ noWaitAfter: true });
  await p.waitForURL((u) => !u.pathname.startsWith("/auth/confirm"), { timeout: 30000 });
  await p.waitForLoadState("networkidle");
  await p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
  await p.getByRole("button", { name: "Claim my profile" }).click();
  await p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 });
  ok("claimed and saved", true, `${((Date.now() - t0) / 1000).toFixed(1)} s, automated`);
  const sp = sql(`select provider_id from public.vendor_listing_drafts where id = '${draftId}'`);

  const areas = sql(`select array_to_string(locations_serviced, ';') from public.service_providers where id = '${sp}'`);
  ok("the listing's service areas are the prepared ones", areas === "Parramatta;Penrith;Hills District", areas);
  ok("the ABN is NOT saved before the owner confirms it", sql(`select coalesce(abn, '') from public.service_providers where id = '${sp}'`) === "");
  ok("no package was created without the owner's price", sql(`select count(*) from public.vendor_packages where provider_id = '${sp}'`) === "0");

  await p.getByText("Finish my profile", { exact: true }).click();
  await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 30000 });
  await p.locator("#finish-abn").waitFor({ timeout: 20000 });
  ok("the ABN field is filled in with the prepared ABN", (await p.locator("#finish-abn").inputValue()).replace(/\D/g, "") === "51824753556");
  const note = (await p.locator("#abn").innerText()).replace(/\s+/g, " ");
  ok("it says where we found it and asks them to check it's theirs", /registered to AP STUDIO PTY LTD/.test(note) && /on your website/.test(note) && /Check it.s yours/.test(note), note.slice(0, 160));
  await p.screenshot({ path: `${out}/finish-abn-prepared.png`, fullPage: false });
  await p.getByRole("button", { name: "Save ABN" }).click();
  await p.getByText("Photos of your work").first().waitFor({ timeout: 30000 });
  ok("their own Save ABN stores it", sql(`select abn from public.service_providers where id = '${sp}'`).replace(/\D/g, "") === "51824753556");

  // Prepared packages offered first; the owner adds the price.
  await p.locator("#packages").scrollIntoViewIfNeeded();
  const pk = (await p.locator("#packages").innerText()).replace(/\s+/g, " ");
  ok("prepared packages are offered as starting points", /We've prepared these from your page/.test(pk) && /Wedding day/.test(pk) && /Engagement shoot/.test(pk), pk.slice(0, 200));
  ok("no generic template is shown instead", !/Event coverage/.test(pk));
  await p.screenshot({ path: `${out}/finish-packages-prepared.png`, fullPage: false });
  await p.getByRole("button", { name: "Wedding day" }).first().click();
  const dialog = p.getByRole("dialog");
  await dialog.waitFor({ timeout: 15000 });
  const nameVal = await dialog.locator('input[id$="name"], input[name="name"]').first().inputValue().catch(() => "");
  ok("the package opens with its name filled in and no price", nameVal === "Wedding day", nameVal);
  const priceInput = dialog.getByLabel(/Price/i).first();
  ok("the price is empty until they type it", (await priceInput.inputValue()) === "");
  await priceInput.fill("2400");
  await dialog.getByRole("button", { name: /Save|Add package/i }).last().click();
  await p.waitForTimeout(3000);
  const saved = sql(`select name || '|' || price_cents from public.vendor_packages where provider_id = '${sp}'`);
  ok("saved with the owner's own price", saved === "Wedding day|240000", saved);

  if (process.env.PHOTO) {
    await go("/vendor-dashboard/finish");
    await p.locator('input[type="file"][aria-label="Choose photos or videos"]').setInputFiles(process.env.PHOTO);
    await p.getByText(/photo added|photos added/i).first().waitFor({ timeout: 60000 }).catch(() => {});
    await go("/vendor-dashboard/finish");
    await p.getByRole("button", { name: "Submit for review" }).click();
    await p.waitForTimeout(3000);
    ok("submitted with prepared ABN, areas and package", sql(`select status from public.service_providers where id = '${sp}'`) === "pending_review");
    ok("whole journey automated time", true, `${((Date.now() - t0) / 1000).toFixed(0)} s (automated, not a vendor time)`);
  }
} catch (e) {
  ok("assisted-prep journey completed", false, String(e.message).split("\n")[0]);
  await p.screenshot({ path: `${out}/error.png`, fullPage: true }).catch(() => {});
}
await browser.close();
const passed = results.filter((x) => x.startsWith("PASS")).length;
const report = [...results, "", `${passed}/${results.length} passed`].join("\n");
writeFileSync(`${out}/results.txt`, report);
console.log(report);
