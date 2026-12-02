// Quote profile journey on the REAL local stack (no production access).
//   LISTING_QUOTE_PROFILE=on app at QA_BASE (default http://localhost:3109),
//   migrations 20261201 + 20261206 applied to supabase_db_evntly-qa.
//   node tests/e2e/real-supabase/quote-journey.mjs <screenshot dir>
// A quote-priced vendor claims a prepared listing, fills "How you quote"
// instead of a package, adds 3 photos, submits, and (once ownership is
// verified) the listing is approved. An hourly vendor with no package can't.
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";

const { chromium } = await import(process.env.PLAYWRIGHT_CORE);
const out = process.argv[2] ?? "quote-journey-shots";
const BASE = process.env.QA_BASE ?? "http://localhost:3109";
const MAIL = "http://127.0.0.1:54324";
mkdirSync(out, { recursive: true });
const sql = (q) =>
  execSync(`docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -At -F '|' -v ON_ERROR_STOP=1`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const run = randomBytes(3).toString("hex");
const ADMIN = sql(`select id from auth.users order by created_at limit 1`);

const b = await chromium.launch({ channel: "chrome" });
async function device() {
  const ctx = await b.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  });
  await ctx.route("**/*", (r) => (new RegExp(`^(${BASE.replace(/[.]/g, "\\.")}|http://127\\.0\\.0\\.1:54321)/`).test(r.request().url()) ? r.continue() : r.abort()));
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
  });
  return { ctx, p: await ctx.newPage() };
}
const go = (p, path) => p.goto(BASE + path, { waitUntil: "networkidle" });
async function skipTour(p) {
  const skip = p.getByRole("button", { name: /^Skip$/ });
  if (await skip.isVisible({ timeout: 1500 }).catch(() => false)) await skip.click();
}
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
  sql("delete from public.rate_limit_buckets");
  await p.locator("#fullName").fill("Jordan Lee");
  await p.locator("#email").fill(email);
  await p.locator("#password").fill(`Tq-${randomBytes(9).toString("base64url")}-x7`);
  await p.locator(`[role=checkbox][aria-labelledby="agreedToTerms-label"]`).click();
  await p.locator(`[role=checkbox][aria-labelledby="agreedToVendorAgreement-label"]`).click();
  await p.locator('form button[type="submit"]').last().click();
  await p.locator("#signup-code").waitFor({ timeout: 20000 });
  await p.locator("#signup-code").fill((await codeFor(email)) ?? "000000");
  await p.locator('form:has(#signup-code) button[type="submit"]').click();
  await p.waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 20000 }).catch(() => {});
  await p.waitForLoadState("networkidle");
}
function prepare(name, pricingModel, extra = {}) {
  const token = randomBytes(32).toString("base64url");
  const data = JSON.stringify({
    serviceType: "decorator",
    businessName: name,
    city: "Parramatta",
    eventTypes: ["Wedding"],
    pricingModel,
    ...extra,
    bio: "Wedding and event styling across Western Sydney, from ceremony arbours to reception tables.",
  }).replace(/'/g, "''");
  const id = sql(
    `select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${data}'::jsonb, null, null, null, '${ADMIN}', 'QA: owner said yes in an Instagram DM', now(), now() + interval '30 days')`
  );
  return { id, token };
}
async function claimAndSave(p, d, email) {
  await go(p, `/become-a-vendor/claim/${d.token}`);
  await skipTour(p);
  await p.getByRole("button", { name: /Review and edit my listing/ }).click();
  await p.waitForURL("**/become-a-vendor/start**");
  await go(p, "/signup?role=vendor");
  await signUp(p, email);
  if (!p.url().endsWith("/become-a-vendor/save")) await go(p, "/become-a-vendor/save");
  await skipTour(p);
  await p.locator("#save-abn").fill("53 004 085 616");
  await p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
  await p.getByRole("button", { name: /Save my listing/ }).click();
  await p.waitForURL("**/vendor-dashboard/finish", { timeout: 25000 }).catch(() => {});
  await skipTour(p);
}
const providerOf = (d) => sql(`select provider_id from public.vendor_listing_drafts where id='${d.id}'`);

// 1. Quote-priced: How you quote → 3 photos → submit → approve after ownership.
try {
  const d = prepare(`QA Quote Stylist ${run}`, "quote");
  const { ctx, p } = await device();
  await claimAndSave(p, d, `quote-${run}@example.test`);
  const sp = providerOf(d);
  ok("Quote-priced listing saved and linked", !!sp, sp);
  ok("'How you quote' section shown", await p.getByRole("heading", { name: "How you quote" }).waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
  ok("Packages marked optional", (await p.getByRole("heading", { name: "Packages (optional)" }).count()) === 1);
  ok("Checklist asks for quote details or a package", (await p.getByText("Add your quote details (or a package)").count()) > 0);
  await p.locator("#quote").screenshot({ path: `${out}/quote-1-form-empty.png` });

  // Suggestions are pre-filled for the vendor to confirm (decorator category).
  ok("Suggested services pre-filled (3 chips) with a confirm prompt", (await p.locator('#quote li').count()) === 3 && (await p.getByText(/We've suggested these/).count()) === 1);
  ok("Suggested customer question pre-filled", ((await p.locator("#qp-needs").inputValue()) || "").length >= 10);
  ok("Nothing counts until confirmed", sql(`select complete from public.listing_completion('${sp}')`) === "f" && sql(`select quote_services is null from public.service_providers where id='${sp}'`) === "t");
  await p.locator('#quote button:has-text("Welcome") , #quote button:has-text("Balloon")').first().click().catch(() => {});
  await p.getByText("Within 24 hours").click();
  await p.locator('input[name="display"][value="range"]').check();
  await p.locator('input[name="rangeMin"]').fill("1500");
  await p.locator('input[name="rangeMax"]').fill("4000");
  // Without the explicit tick the range is refused and stays private.
  await p.getByRole("button", { name: /Confirm quote details|Save quote details/ }).click();
  await p.getByText(/tick/).first().waitFor({ timeout: 8000 }).catch(() => {});
  ok("Range not published without the explicit tick", sql(`select public_range_min is null from public.service_providers where id='${sp}'`) === "t");
  await p.locator('input[name="publishRange"]').check();
  await p.getByRole("button", { name: /Confirm quote details|Save quote details/ }).click();
  // (Not getByText("Saved"): the bottom navigation has a "Saved" tab.) Wait for the database.
  for (let i = 0; i < 40 && sql(`select public_range_min is not null from public.service_providers where id='${sp}'`) !== "t"; i++) await p.waitForTimeout(250);
  const row = sql(`select cardinality(quote_services) >= 3, quote_reply_hours, price_display, public_range_min, public_range_max from public.service_providers where id='${sp}'`).split("|");
  ok("Confirmed: services, 24 h, range shown by choice", row.join("|") === "t|24|range|1500|4000", row.join("|"));
  await p.locator("#quote").screenshot({ path: `${out}/quote-1-form-confirmed.png` });
  ok("Without photos it's still incomplete", sql(`select complete from public.listing_completion('${sp}')`) === "f");

  // Photos are uploaded through storage in real life; here the 3 rows stand in for them.
  sql(`insert into public.portfolio_items (provider_id, owner_user_id, owner_email, media_type, media_url) select '${sp}', owner_user_id, coalesce(owner_email, 'qa@example.test'), 'image', 'https://example.test/p' || g || '.jpg' from public.service_providers, generate_series(1,3) g where id='${sp}'`);
  ok("3 photos + quote details = complete, no package needed", sql(`select complete from public.listing_completion('${sp}')`) === "t");
  await go(p, "/vendor-dashboard/finish");
  await skipTour(p);
  await p.screenshot({ path: `${out}/quote-2-finish-complete.png`, fullPage: true });
  const submit = p.getByRole("button", { name: "Submit for review" });
  ok("Submit for review is enabled", await submit.isEnabled({ timeout: 5000 }).catch(() => false));
  await submit.click();
  let st = "";
  for (let i = 0; i < 20 && st !== "pending_review"; i++) {
    await p.waitForTimeout(500);
    st = sql(`select status from public.service_providers where id='${sp}'`);
  }
  await p.screenshot({ path: `${out}/quote-2b-after-submit.png`, fullPage: true });
  ok("Submitted: pending review", st === "pending_review", st);

  // Approval still needs ownership (claimed without email: code not yet entered).
  let gate = "";
  try {
    sql(`update public.service_providers set status='approved' where id='${sp}'`);
  } catch (e) {
    gate = String(e.stderr ?? e.message);
  }
  ok("Approval waits for ownership verification", /proven they own/.test(gate));
  const code = sql(`select ownership_code from public.vendor_listing_drafts where id='${d.id}'`);
  // Admin "Mark sent" (admin_ownership_action): the code only works once sent.
  sql(`select public.admin_ownership_action('${d.id}', (select created_by from public.vendor_listing_drafts where id='${d.id}'), 'code_sent', 'IG thread with @qa_business', '${code}')`);
  await go(p, "/vendor-dashboard/finish");
  await skipTour(p);
  await p.locator("#ownership-code").fill(`EV-${code}`);
  await p.getByRole("button", { name: "Confirm" }).first().click();
  await p.waitForTimeout(1500);
  sql(`update public.service_providers set status='approved' where id='${sp}'`);
  ok("Approved once ownership is verified: no package needed", sql(`select status from public.service_providers where id='${sp}'`) === "approved");

  // The private range isn't readable by the public.
  const anonKey =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const pub = await fetch(`http://127.0.0.1:54321/rest/v1/service_providers?id=eq.${sp}&select=quote_services,quote_reply_hours`, { headers: { apikey: anonKey } });
  const hidden = await fetch(`http://127.0.0.1:54321/rest/v1/service_provider_quote_ranges?select=*`, { headers: { apikey: anonKey } });
  ok("Public can read services and reply time", pub.ok && (await pub.json())[0]?.quote_reply_hours === 24);
  const shown = await fetch(`http://127.0.0.1:54321/rest/v1/service_providers?id=eq.${sp}&select=price_display,public_range_min,public_range_max`, { headers: { apikey: anonKey } });
  ok("Public sees the range the vendor chose to show", shown.ok && (await shown.json())[0]?.public_range_max === 4000);
  const hiddenBody = hidden.ok ? await hidden.json() : null;
  ok("Public can't read the private range table", !hidden.ok || (Array.isArray(hiddenBody) && hiddenBody.length === 0), `${hidden.status} ${JSON.stringify(hiddenBody)?.slice(0, 60)}`);
  await ctx.close();
} catch (e) {
  ok("quote journey completed", false, String(e.message).split("\n")[0]);
}

// 2. Hourly-priced with photos but no package: not complete, can't submit, no quote section.
try {
  const d = prepare(`QA Hourly DJ ${run}`, "hourly", { serviceType: "dj", hourlyRate: 150 });
  const { ctx, p } = await device();
  await claimAndSave(p, d, `hourly-${run}@example.test`);
  const sp = providerOf(d);
  sql(`insert into public.portfolio_items (provider_id, owner_user_id, owner_email, media_type, media_url) select '${sp}', owner_user_id, coalesce(owner_email, 'qa@example.test'), 'image', 'https://example.test/h' || g || '.jpg' from public.service_providers, generate_series(1,3) g where id='${sp}'`);
  await go(p, "/vendor-dashboard/finish");
  await skipTour(p);
  ok("Hourly vendor: no 'How you quote' section", (await p.getByRole("heading", { name: "How you quote" }).count()) === 0);
  ok("Hourly vendor: package still required (submit disabled)", !(await p.getByRole("button", { name: "Submit for review" }).isEnabled().catch(() => true)));
  await p.screenshot({ path: `${out}/quote-3-hourly-needs-package.png`, fullPage: true });
  await ctx.close();
} catch (e) {
  ok("hourly check completed", false, String(e.message).split("\n")[0]);
}

// 3. Per-category minimum (20261207): a DJ needs 1 photo + a 150-character
//    description; a florist still needs 3 photos. Skipped if not applied.
if (sql(`select to_regproc('public.min_photos_for') is not null`) === "t") {
  try {
    const long = "We run the dance floor from the first song to the last: we plan the night with you, read the room, keep the MC in the loop and bring our own lights and sound.";
    const d = prepare(`QA One-Photo DJ ${run}`, "hourly", { serviceType: "dj", hourlyRate: 180, bio: long });
    const { ctx, p } = await device();
    await claimAndSave(p, d, `dj1-${run}@example.test`);
    const sp = providerOf(d);
    sql(`update public.service_providers set bio = '${long.replace(/'/g, "''")}' where id='${sp}'`);
    sql(`insert into public.portfolio_items (provider_id, owner_user_id, owner_email, media_type, media_url) select '${sp}', owner_user_id, coalesce(owner_email, 'qa@example.test'), 'image', 'https://example.test/dj.jpg' from public.service_providers where id='${sp}'`);
    sql(`insert into public.vendor_packages (provider_id, name, price_cents, active) values ('${sp}', 'Party set (4 hours)', 72000, true)`);
    await go(p, "/vendor-dashboard/finish");
    await skipTour(p);
    ok("DJ checklist asks for 1 photo and the description", (await p.getByText("Add a photo of you at work or your setup").count()) > 0 && (await p.getByText(/Describe how you run the day/).count()) > 0);
    const submit = p.getByRole("button", { name: "Submit for review" });
    ok("DJ with 1 photo + description + package can submit", await submit.isEnabled({ timeout: 5000 }).catch(() => false));
    await submit.click();
    let st = "";
    for (let i = 0; i < 20 && st !== "pending_review"; i++) {
      await p.waitForTimeout(500);
      st = sql(`select status from public.service_providers where id='${sp}'`);
    }
    ok("DJ submitted: pending review", st === "pending_review", st);
    await p.screenshot({ path: `${out}/quote-4-dj-one-photo.png`, fullPage: true });
    await ctx.close();

    const f = prepare(`QA One-Photo Florist ${run}`, "fixed", { serviceType: "florist", basePrice: 900, bio: long });
    const F = await device();
    await claimAndSave(F.p, f, `fl1-${run}@example.test`);
    const fsp = providerOf(f);
    sql(`insert into public.portfolio_items (provider_id, owner_user_id, owner_email, media_type, media_url) select '${fsp}', owner_user_id, coalesce(owner_email, 'qa@example.test'), 'image', 'https://example.test/f.jpg' from public.service_providers where id='${fsp}'`);
    sql(`insert into public.vendor_packages (provider_id, name, price_cents, active) values ('${fsp}', 'Bridal bouquet', 30000, true)`);
    await go(F.p, "/vendor-dashboard/finish");
    await skipTour(F.p);
    ok("Florist with 1 photo can't submit (3 needed)", !(await F.p.getByRole("button", { name: "Submit for review" }).isEnabled().catch(() => true)));
    await F.ctx.close();
  } catch (e) {
    ok("per-category check completed", false, String(e.message).split("\n")[0]);
  }
}

await b.close();
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} passed, ${results.filter((r) => r.startsWith("FAIL")).length} failed`);
