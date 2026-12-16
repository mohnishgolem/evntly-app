// Vendor acquisition journey QA against the isolated mock (no real accounts,
// vendors or data). Phone-sized Chrome, every non-local request aborted.
//   node tests/e2e/mock-supabase.mjs        (restart between runs)
//   isolated dev server on :3100 (see README)
//   node tests/e2e/vendor-journey.mjs [screenshot dir]
import { createHash, randomBytes } from "node:crypto";
const { chromium } = await import(new URL("../../.claude/skills/reverse-engineer-app/scripts/node_modules/playwright-core/index.mjs", import.meta.url).href);
const out = process.argv[2] ?? "/tmp";
const BASE = process.env.QA_BASE ?? "http://localhost:3100", MOCK = process.env.QA_MOCK ?? "http://127.0.0.1:54399";
const ALLOWED = new RegExp(`^(${BASE}|${MOCK})/`.replaceAll(".", "\\."));
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const table = async (t) => (await fetch(`${MOCK}/rest/v1/${t}`)).json();
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

const b = await chromium.launch({ channel: "chrome" });
const errors = [];
// React's development-only Server Component performance track sometimes
// throws this after a server-side redirect (performance.measure is only
// called by react-*-development builds, never in production). Not ours.
const DEV_ONLY = /Failed to execute 'measure' on 'Performance': .* cannot have a negative time stamp/;
async function device({ width = 390, height = 844, signedIn = false } = {}) {
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 700, hasTouch: width < 700, userAgent: IPHONE });
  await ctx.route("**/*", (r) => (ALLOWED.test(r.request().url()) ? r.continue() : r.abort()));
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
    document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "nextjs-portal{display:none!important}"; document.head.appendChild(st); });
  });
  if (signedIn) {
    const { access_token, user } = await (await fetch(`${MOCK}/__qa/token`)).json();
    const session = { access_token, refresh_token: "qa-refresh", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, user };
    await ctx.addCookies([{ name: "sb-127-auth-token", value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"), domain: "localhost", path: "/" }]);
  }
  const p = await ctx.newPage();
  p.on("pageerror", (e) => !DEV_ONLY.test(e.message) && errors.push(e.message.slice(0, 160)));
  return { ctx, p };
}
const shot = (p, name, full = false) => p.screenshot({ path: `${out}/${name}.png`, fullPage: full });
const go = async (p, path) => { const r = await p.goto(BASE + path, { waitUntil: "networkidle" }); await p.waitForTimeout(400); return r?.status(); };
const draftCookie = async (ctx) => (await ctx.cookies()).find((c) => c.name === "evntly_vdraft");
const cont = (p) => p.getByRole("button", { name: /^(Continue|Skip for now)$/ }).click();

// ── Timing mode: open claim link → authenticated → listing saved ────────
// node tests/e2e/vendor-journey.mjs <screenshot dir> --timing
// A prepared draft (no owner email: ownership by code) is opened on four
// phone profiles. Every request is measured end to end by the browser
// against the local stack; typing is instant, so the times are the product's
// own waiting (page loads, server actions), not a person's reading time.
const PROFILES = [
  { name: "iphone-safari", width: 390, height: 844, ua: IPHONE },
  { name: "android-chrome", width: 412, height: 915, ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36" },
  { name: "instagram-iab", width: 390, height: 844, ua: IPHONE.replace(" Safari/604.1", " Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_5; en_AU; en-AU; scale=3.00; 1179x2556; 657412345)") },
  { name: "facebook-iab", width: 390, height: 844, ua: IPHONE.replace(" Safari/604.1", " [FBAN/FBIOS;FBAV/489.0.0.41.109;FBBV/654321;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.5;FBSS/3;FBCR/;FBID/phone;FBLC/en_AU;FBOP/5]") },
];
async function seedPrepared(tag) {
  const token = randomBytes(32).toString("base64url");
  await fetch(`${MOCK}/rest/v1/vendor_listing_drafts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      token_hash: createHash("sha256").update(token).digest("hex"),
      origin: "assisted", email: null,
      permission_note: "QA fixture: owner said yes by Instagram DM", permission_at: new Date().toISOString(),
      data: { serviceType: "photographer", businessName: `QA Harbour Studio ${tag}`, city: "Mosman", eventTypes: ["Wedding", "Birthday"], pricingModel: "from", basePrice: 900, bio: "Relaxed, candid wedding and birthday photography around Sydney.", packages: [{ name: "Half day", description: "4 hours, edited gallery", price: 900, includedHours: 4, inclusions: [], approved: true }] },
      expires_at: new Date(Date.now() + 864e6).toISOString(),
      claimed_at: null, revoked_at: null, claim_opened_at: null, updated_at: new Date().toISOString(),
    }),
  });
  return token;
}
async function timeClaim(profile) {
  const ctx = await b.newContext({ viewport: { width: profile.width, height: profile.height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: profile.ua });
  await ctx.route("**/*", (r) => (ALLOWED.test(r.request().url()) ? r.continue() : r.abort()));
  await ctx.addInitScript(() => { document.cookie = "evntly_ad_consent=denied; path=/"; document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "nextjs-portal{display:none!important}"; document.head.appendChild(st); }); });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => !DEV_ONLY.test(e.message) && errors.push(`${profile.name}: ${e.message.slice(0, 160)}`));
  const email = `qa-${profile.name}-${Date.now()}@example.test`;
  const tag = `${profile.name}-${Date.now().toString(36)}`;
  const token = await seedPrepared(tag);
  const marks = {};
  const t0 = performance.now();
  let paused = 0; // test-only waits and screenshots, not the product's time
  const mark = (k) => (marks[k] = Math.round(performance.now() - t0 - paused));
  const snap = async (name, full) => { const t = performance.now(); await shot(p, name, full); paused += performance.now() - t; };
  let taps = 0, typed = 0, screens = 1;
  const tap = async (loc) => { taps++; await loc.click(); };
  const type = async (loc, text) => { typed += text.length; await loc.fill(text); };

  await p.goto(`${BASE}/become-a-vendor/claim/${token}`, { waitUntil: "load" });
  mark("link_open");
  await snap(`${profile.name}-1-claim-link`);
  const threeScreens = (await p.getByRole("button", { name: /Looks right: save it as mine/ }).count()) > 0;
  if (threeScreens) {
    // Screen 1 (review) → 2 (sign in): one tap.
    await tap(p.getByRole("button", { name: /Looks right: save it as mine/ }));
  } else {
    await tap(p.getByRole("button", { name: /Review and edit my listing/ }));
    await p.waitForURL("**/become-a-vendor/start?review=1");
    await p.locator("a", { hasText: "Save my listing" }).waitFor();
    mark("review"); screens++;
    await snap(`${profile.name}-2-review`);
    await tap(p.locator("a", { hasText: "Save my listing" }));
  }
  await p.waitForURL("**/become-a-vendor/sign-in");
  await p.locator("#code-email").waitFor();
  mark("sign_in_screen"); screens++;
  const googleShown = (await p.getByRole("button", { name: /Continue with Google/ }).count()) > 0;
  await snap(`${profile.name}-3-sign-in`);
  await type(p.locator("#code-email"), email);
  await tap(p.getByRole("checkbox", { name: /Terms/ }));
  await tap(p.getByRole("button", { name: "Email me a code" }));
  await p.locator("#email-code").waitFor();
  mark("code_sent"); screens++;
  await snap(`${profile.name}-4-code`);
  const { code } = await (await fetch(`${MOCK}/__qa/otp?email=${encodeURIComponent(email)}`)).json();
  await type(p.locator("#email-code"), code); // 6 digits auto-submit
  await p.waitForURL("**/become-a-vendor/save", { timeout: 20000 });
  await p.getByRole("button", { name: /Save my listing/ }).waitFor();
  mark("authenticated"); screens++;
  await snap(`${profile.name}-5-save`);
  const pauseStart = performance.now();
  await p.waitForTimeout(800); // the tour opens after hydration, if it's going to
  const tourOnSave = (await p.getByText(/Step 1 of 7/).count()) > 0;
  paused += performance.now() - pauseStart;
  if (await p.locator("#save-abn").count()) await type(p.locator("#save-abn"), "53004085616");
  await tap(p.getByRole("checkbox", { name: /Vendor Service Agreement/ }));
  await tap(p.getByRole("button", { name: /Save my listing/ }));
  await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 20000 });
  await p.getByRole("heading", { name: /Finish your listing/ }).waitFor({ timeout: 20000 });
  mark("listing_saved"); screens++;
  await snap(`${profile.name}-6-saved`);
  const savedBanner = (await p.getByText(/is saved$/).count()) > 0;
  // The vendor never sees the ownership code: it is sent to the business's own
  // channel and typed here. Simulate the message arriving, then type it.
  const codeBox = (await p.locator("#ownership-code").count()) > 0;
  const codeShown = /EV-[A-HJ-NP-Z2-9]{6}/.test(await p.locator("main, body").first().innerText());
  let codeConfirmed = false;
  if (codeBox) {
    const { code: ownership } = await (await fetch(`${MOCK}/__qa/ownership-code?name=${encodeURIComponent(`QA Harbour Studio ${tag}`)}`)).json();
    await p.locator("#ownership-code").fill(`EV-${ownership}`);
    await p.getByRole("button", { name: "Confirm" }).click();
    codeConfirmed = await p.getByText(/Confirmed\. Thanks|Business ownership confirmed/).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  }
  const abnStep = (await p.locator("#finish-abn").count()) > 0;
  await snap(`${profile.name}-7-finish-full`, true);
  const drafts = await table("vendor_listing_drafts");
  const claimed = drafts.find((d) => d.data?.businessName === `QA Harbour Studio ${tag}`);
  await ctx.close();
  return { profile: profile.name, flow: threeScreens ? "3-screen" : "builder", ...marks, screens, taps, typed_chars: typed, google_button: googleShown, claimed: !!claimed?.claimed_at, ownership: claimed?.ownership_method ?? null, saved_banner: savedBanner, code_box: codeBox, code_hidden: !codeShown, code_confirmed: codeConfirmed, abn_on_finish: abnStep, tour_on_save: tourOnSave };
}
if (process.argv.includes("--timing")) {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(out, { recursive: true });
  const runs = Number(process.env.QA_RUNS ?? 3);
  const rows = [];
  // One warm-up so dev-mode compilation isn't counted as the product's time.
  await timeClaim({ ...PROFILES[0], name: "warmup" }).catch((e) => console.error("warmup", e.message));
  for (let i = 0; i < runs; i++) for (const prof of PROFILES) rows.push({ run: i + 1, ...(await timeClaim(prof)) });
  writeFileSync(`${out}/timings.json`, JSON.stringify(rows, null, 2));
  console.table(rows);
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  for (const prof of PROFILES) {
    const r = rows.filter((x) => x.profile === prof.name);
    console.log(`${prof.name}: median open→authenticated ${med(r.map((x) => x.authenticated))} ms, open→saved ${med(r.map((x) => x.listing_saved))} ms, ${r[0].screens} screens, ${r[0].taps} taps, ${r[0].typed_chars} chars, Google shown: ${r[0].google_button}, claimed: ${r.every((x) => x.claimed)}`);
  }
  console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
  await b.close();
  process.exit(0);
}

// ── 1. Landing ──────────────────────────────────────────────────────────
let { ctx, p } = await device();
ok("Landing loads", (await go(p, "/become-a-vendor?src=instagram_dm&v=long")) === 200);
const h1 = await p.locator("h1").innerText();
ok("Leads with the opportunity, not requirements", /next client/i.test(h1), h1);
const foldText = await p.evaluate(() => [...document.querySelectorAll("main *, body > div *")].filter((e) => !e.children.length && e.getBoundingClientRect().bottom < innerHeight && e.textContent.trim()).map((e) => e.textContent.trim()).join(" "));
ok("No ABN or paperwork on the first screen", !/ABN|agreement/i.test(foldText));
ok("Start CTA on the first screen", await p.locator("a", { hasText: "Create my free listing" }).first().isVisible());
await shot(p, "01-landing-fold");
await shot(p, "02-landing-full", true);
await p.getByRole("button", { name: "2", exact: true }).click();
const scenario = await p.locator("dl[aria-live]").innerText();
ok("Scenario uses the vendor's own numbers ($800 × 2)", /\$1,600/.test(scenario) && /\$0/.test(scenario), scenario.replace(/\s+/g, " "));
ok("Scenario says hypothetical, not a forecast", (await p.getByText(/isn't a forecast/).count()) > 0 && (await p.getByText("Hypothetical scenario", { exact: true }).count()) > 0);
await p.getByText("Hypothetical scenario", { exact: true }).scrollIntoViewIfNeeded();
await shot(p, "03-scenario");
await p.locator("#terms-heading").scrollIntoViewIfNeeded();
await shot(p, "04-pricing-eligibility");
await p.locator("#help-heading").scrollIntoViewIfNeeded();
await shot(p, "05-assisted-help");
ok("Pricing, eligibility and checks are spelled out", (await p.locator("#terms-heading").count()) === 1 && (await p.getByText(/currently free/).count()) > 0);
const landingViews = (await table("page_views")).filter((v) => v.kind === "vendor_landing");
ok("Landing view recorded with its source", landingViews.some((v) => v.source === "instagram_dm"), JSON.stringify(landingViews.map((v) => v.source)));

// ── 2. Builder, one question per screen ─────────────────────────────────
await p.locator("a", { hasText: "Create my free listing" }).first().click();
await p.waitForURL(/\/become-a-vendor\/start(\?|$)/); // #110 keeps ?src= on the link
await p.waitForTimeout(500);
ok("No account needed to start", !(await p.url()).includes("signup"));
await shot(p, "06-q1-category");
await p.getByRole("button", { name: "Photographer" }).click();
await p.waitForTimeout(600);
ok("Picking a category moves to the next question", /business called/.test(await p.locator("h1").innerText()));
await p.getByPlaceholder("e.g. Harbourlight Photography").fill("QA Lens Studio");
await shot(p, "07-q2-name");
await cont(p);
await p.waitForTimeout(800);
const draftsAfterName = await table("vendor_listing_drafts");
const ck = await draftCookie(ctx);
ok("Draft saved privately after the first two answers", draftsAfterName.length === 1 && draftsAfterName[0].data?.businessName === "QA Lens Studio");
ok("Only the token's SHA-256 is stored", /^[0-9a-f]{64}$/.test(draftsAfterName[0]?.token_hash ?? "") && !!ck && createHash("sha256").update(ck.value).digest("hex") === draftsAfterName[0].token_hash);
ok("Draft cookie is httpOnly", !!ck?.httpOnly);
await p.locator("#vj-city").fill("Mosman");
await p.keyboard.press("Escape");
await shot(p, "08-q3-location");
await cont(p);
await p.getByRole("button", { name: "Wedding" }).click();
await p.getByRole("button", { name: "Birthday" }).click();
await shot(p, "09-q4-events");
await cont(p);
await p.getByRole("radio", { name: /Starting from/ }).click();
await p.locator("#vj-price").fill("900");
await shot(p, "10-q5-pricing");
await cont(p);
await p.getByRole("button", { name: /Help me write it/ }).click();
await p.locator("#vj-notes").fill("relaxed candid style. edited gallery in three weeks");
await p.getByRole("button", { name: /Write it for me/ }).click();
await p.getByText(/Suggestion: check it/).waitFor({ timeout: 15000 });
// The builder may already show a description prepared from the earlier answers;
// wait for the one written from these notes.
await p.getByText(/Relaxed candid style/).first().waitFor({ timeout: 15000 }).catch(() => {});
const suggestion = await p.locator("text=Suggestion: check it").locator("..").innerText();
ok("Suggested description uses only the vendor's words", /QA Lens Studio is a photographer based in Mosman/.test(suggestion) && /Relaxed candid style/.test(suggestion) && !/\d/.test(suggestion));
await shot(p, "11-q6-about-suggestion");
await p.getByRole("button", { name: /Use this/ }).click();
ok("Vendor approves the suggestion before it's used", (await p.locator("#vj-bio").inputValue()).startsWith("QA Lens Studio"));
await cont(p);
const pkgPrice = p.locator("#vj-pkg-0");
ok("Starter package starts at the vendor's own starting price", (await pkgPrice.inputValue()) === "900");
ok("Price fields show $ inside the box", (await p.locator("#vj-pkg-0").evaluate((el) => el.parentElement?.textContent?.includes("$"))) === true);
await pkgPrice.fill("");
const priceGate = p.getByRole("button", { name: "Add a price to continue" });
ok("Package price is required (no skipping)", (await priceGate.count()) === 1 && (await priceGate.isDisabled()) && (await p.getByRole("button", { name: "Skip for now" }).count()) === 0);
await pkgPrice.fill("900");
ok("A price unlocks Continue", await p.getByRole("button", { name: /^Continue$/ }).isEnabled());
// Switching to custom quotes keeps everything, and switching back restores it.
const bioBefore = await p.evaluate(() => JSON.parse(localStorage.getItem("evntly_vendor_draft_v1") || "{}").draft?.bio ?? "");
await p.getByRole("button", { name: "Prefer to quote each job instead?" }).click();
ok("Can switch to custom quotes from the package step", (await p.getByRole("button", { name: /^(Continue|Skip for now)$/ }).isEnabled()) && (await p.getByText(/Customers can still ask you for a quote/).count()) === 1);
await p.getByRole("button", { name: /^Back$/ }).click();
await p.getByRole("button", { name: /^Back$/ }).click();
await p.getByRole("radio", { name: /Fixed price/ }).click();
await cont(p);
await cont(p);
ok("Fixed-price vendors see \"Set your package price\"", (await p.locator("h1").innerText()).trim() === "Set your package price");
await p.getByRole("button", { name: /^Back$/ }).click();
await p.getByRole("button", { name: /^Back$/ }).click();
await p.getByRole("radio", { name: /Starting from/ }).click();
ok("Switching back keeps the starting price", (await p.locator("#vj-price").inputValue()) === "900");
await cont(p);
await cont(p);
const bioAfter = await p.evaluate(() => JSON.parse(localStorage.getItem("evntly_vendor_draft_v1") || "{}").draft?.bio ?? "");
ok("Switching pricing loses no answers", bioAfter === bioBefore && (await p.locator("#vj-pkg-0").inputValue()) === "900");
await shot(p, "12-q7-packages");
await p.getByRole("button", { name: /Preview/ }).click();
await p.getByRole("dialog").waitFor();
ok("Phones can open the live preview at any step", (await p.getByRole("dialog").innerText()).includes("QA Lens Studio"));
await shot(p, "12b-preview-sheet");
await p.keyboard.press("Escape");
await p.waitForTimeout(300);
await cont(p);
await p.waitForTimeout(700);
ok("Review shows the live preview", (await p.getByRole("article", { name: "Listing preview" }).first().innerText()).includes("QA Lens Studio"));
const previewText = await p.getByRole("article", { name: "Listing preview" }).first().innerText();
ok("Preview reflects answers (price, package, events)", /\$900/.test(previewText) && /Event photography/.test(previewText) && /Wedding/.test(previewText));
await shot(p, "13-review", true);
const saveLink = p.locator("a", { hasText: "Save my listing" });
ok("Save asks for an account only now (passwordless sign-in)", (await saveLink.getAttribute("href")) === "/become-a-vendor/sign-in");
const stored = (await table("vendor_listing_drafts"))[0];
ok("Server copy has every answer", stored.data.city === "Mosman" && stored.data.eventTypes.length === 2 && stored.data.packages[0]?.approved === true);

// Preview sheet on phones mid-flow

// ── 3. Secure recovery on another device ────────────────────────────────
const other = await device();
await go(other.p, "/become-a-vendor/start");
ok("Another device starts empty (nothing leaks without the link)", !(await other.p.content()).includes("QA Lens Studio"));
await go(other.p, `/become-a-vendor/resume/${ck.value}`);
await other.p.waitForTimeout(600);
ok("Private link restores the draft on another device", other.p.url().endsWith("/become-a-vendor/start") && (await other.p.content()).includes("QA Lens Studio"));
await shot(other.p, "14-resumed-other-device");
await go(other.p, `/become-a-vendor/resume/${randomBytes(32).toString("base64url")}`);
ok("A guessed link is refused", other.p.url().includes("link=expired"));
await other.ctx.close();

// Email me a link: rotates the token, so the old link stops working.
await go(p, "/become-a-vendor/start?review=1");
await p.getByRole("button", { name: "Finish later" }).click();
await p.locator("#vj-email").fill("qa-vendor@example.test");
await p.getByText(/Email me this one link/).click();
await p.getByRole("button", { name: /Email me a link/ }).click();
await p.getByText(/^Sent\./).waitFor({ timeout: 10000 }).catch(() => {});
ok("Email-a-link confirms", (await p.getByText(/Sent\. Check/).count()) > 0);
const rotated = await draftCookie(ctx);
ok("Link token rotated", rotated.value !== ck.value);
const third = await device();
await go(third.p, `/become-a-vendor/resume/${ck.value}`);
ok("Old link no longer works", third.p.url().includes("link=expired"));
await third.ctx.close();

// ── 4. Desktop: questions beside a live preview ─────────────────────────
const desk = await device({ width: 1280, height: 860 });
await desk.ctx.addCookies([{ ...rotated }]);
await go(desk.p, "/become-a-vendor/start");
await desk.p.getByRole("button", { name: /Back/ }).first().click();
await desk.p.waitForTimeout(400);
ok("Desktop shows the preview beside the question", await desk.p.getByRole("complementary", { name: "Live preview" }).isVisible());
await shot(desk.p, "15-desktop-builder");
await desk.ctx.close();

// ── 5. Assisted draft + claim link ──────────────────────────────────────
const claimToken = randomBytes(32).toString("base64url");
await fetch(`${MOCK}/rest/v1/vendor_listing_drafts`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    id: "44444444-4444-4444-8444-444444444444",
    token_hash: createHash("sha256").update(claimToken).digest("hex"),
    origin: "assisted",
    email: "qa-customer@example.test",
    permission_note: "QA fixture: owner said yes",
    permission_at: new Date().toISOString(),
    data: { serviceType: "dj", businessName: "QA Sound Co", city: "Chatswood", eventTypes: ["Party"], pricingModel: "from", basePrice: 700, bio: "Open-format DJ sets for parties.", packages: [] },
    expires_at: new Date(Date.now() + 864e6).toISOString(),
    claimed_at: null, revoked_at: null, claim_opened_at: null, updated_at: new Date().toISOString(),
  }),
});
const owner = await device();
await go(owner.p, `/become-a-vendor/claim/${claimToken}`);
ok("Claim page shows the prepared draft privately", (await owner.p.content()).includes("QA Sound Co") && (await owner.p.getByText(/Private\./).count()) > 0);
ok("Claim page is not indexed and sends no referrer", (await owner.p.locator('meta[name="robots"][content*="noindex"]').count()) > 0 && (await owner.p.locator('meta[name="referrer"][content="no-referrer"]').count()) > 0);
await shot(owner.p, "16-claim-link", true);
ok("Claim page offers save-as-mine and edit-first", (await owner.p.getByRole("button", { name: /Looks right: save it as mine/ }).count()) === 1);
await owner.p.getByRole("button", { name: /Change something first/ }).click();
await owner.p.waitForURL("**/become-a-vendor/start?review=1");
await owner.p.waitForTimeout(600);
ok("Owner lands on review with the team-prepared note", (await owner.p.getByText(/Our team prepared this draft with you/).count()) > 0);
await shot(owner.p, "17-claim-review");
const opened = (await table("vendor_listing_drafts")).find((d) => d.id === "44444444-4444-4444-8444-444444444444");
ok("Claim link opening is recorded", !!opened?.claim_opened_at);
await go(owner.p, `/become-a-vendor/claim/${randomBytes(32).toString("base64url")}`);
ok("Unknown claim link shows the expired page", (await owner.p.getByText("This link has expired").count()) > 0);
await owner.ctx.close();

// ── 6. Saving needs a verified account; then ABN + agreement ───────────
await go(p, "/become-a-vendor/save");
ok("Signed out: saving goes to sign-in", p.url().includes("/become-a-vendor/sign-in"));
await ctx.close();

const signed = await device({ signedIn: true });
await signed.ctx.addCookies([{ ...rotated }]);
await go(signed.p, "/vendor-signup");
// The redirect is a server-component redirect: on a production build it can land after "load".
await signed.p.waitForURL("**/become-a-vendor/save", { timeout: 15000 }).catch(() => {});
await signed.p.getByRole("button", { name: /Save my listing/ }).waitFor({ timeout: 15000 }).catch(() => {});
ok("After sign-up, a vendor with a draft continues it (not a blank form)", signed.p.url().endsWith("/become-a-vendor/save"), signed.p.url());
const saveBtn = signed.p.getByRole("button", { name: /Save my listing/ });
if (await signed.p.locator("#save-abn").count()) {
  ok("Save page asks for ABN and the agreement", (await signed.p.getByText(/Vendor Service Agreement/).count()) > 0);
  ok("Save stays disabled without a valid ABN and agreement", await saveBtn.isDisabled());
  await signed.p.locator("#save-abn").fill("12 345 678 901");
  ok("Invalid ABN is flagged", (await signed.p.getByText(/doesn't look like a valid ABN/).count()) > 0);
  await signed.p.locator("#save-abn").fill("53 004 085 616");
  await signed.p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
  await shot(signed.p, "18-save-abn-agreement", true);
  ok("Valid ABN + agreement enables Save", await saveBtn.isEnabled());
} else {
  // CLAIM_SAVE_BEFORE_ABN=on: confirm & save is one tick; the ABN comes on the finish page.
  ok("Confirm & save asks only for the agreement", (await signed.p.getByText(/Vendor Service Agreement/).count()) > 0 && (await saveBtn.isDisabled()));
  await signed.p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
  await shot(signed.p, "18-confirm-and-save", true);
  ok("Agreement enables Save", await saveBtn.isEnabled());
}
await saveBtn.click();
await signed.p.waitForURL("**/vendor-dashboard/**", { timeout: 15000 }).catch(() => {});
ok("Saved listing goes to the finish page (photos, then submit for review)", signed.p.url().includes("/vendor-dashboard/finish"), signed.p.url());
// Photos, then submit for review: the end of the journey.
const photoInput = signed.p.locator('input[type="file"]').first();
await photoInput.setInputFiles(new URL("../../public/images/hero-sydney.jpg", import.meta.url).pathname);
await signed.p.getByText(/Added|added/).first().waitFor({ timeout: 15000 }).catch(() => {});
await signed.p.waitForTimeout(1500);
ok("Photo upload saves to the listing", (await table("funnel_events")).some((e) => e.event === "photo_added"));
await shot(signed.p, "19-finish-photo", true);
const submitBtn = signed.p.getByRole("button", { name: /Submit for review/ });
await submitBtn.waitFor({ timeout: 10000 }).catch(() => {});
ok("Submit for review is offered once a photo is in", (await submitBtn.count()) > 0 && (await submitBtn.first().isEnabled()));
if (await submitBtn.count()) {
  await submitBtn.first().click();
  await signed.p.waitForTimeout(2500);
}
ok("Listing submitted for review", (await table("funnel_events")).some((e) => e.event === "listing_submitted"));
await shot(signed.p, "20-submitted", true);
const claimed = (await table("vendor_listing_drafts")).find((d) => d.data?.businessName === "QA Lens Studio");
ok("Draft marked as claimed by the account", !!claimed?.claimed_at && !!claimed?.claimed_by);
const inserted = (await table("service_providers"));
void inserted;
await signed.ctx.close();

// ── 7. Funnel + existing pages unchanged ────────────────────────────────
const events = (await table("funnel_events")).map((e) => e.event + (e.detail ? `:${e.detail}` : ""));
for (const e of ["vendor_cta:hero", "calculator_used", "builder_started", "builder_step:category", "builder_step:pricing", "builder_preview", "draft_saved", "suggestion_used:plain", "draft_link_sent", "draft_resumed", "claim_link_opened", "listing_created:self"]) {
  ok(`Funnel records ${e}`, events.includes(e));
}
const regress = await device();
for (const path of ["/", "/founding-vendors", "/vendor-signup", "/explore", "/plan", "/how-it-works"]) {
  const s = await go(regress.p, path);
  ok(`Existing page still loads: ${path}`, s === 200, String(s));
}
// One vendor entry point: old addresses lead to the builder, keeping their source tags.
await go(regress.p, "/vendor-signup?src=instagram_dm");
ok("/vendor-signup (signed out) leads to the builder with its source", regress.p.url().endsWith("/become-a-vendor/start?src=instagram_dm"), regress.p.url());
await go(regress.p, `/signup?role=vendor&next=${encodeURIComponent("/founding-vendors/claim?src=meta_ads&claim=1")}`);
ok("Vendor sign-up form leads to the builder (founding source kept)", regress.p.url().endsWith("/become-a-vendor/start?src=meta_ads"), regress.p.url());
await go(regress.p, "/signup");
ok("Customer sign-up is unchanged", regress.p.url().endsWith("/signup"));
await go(regress.p, "/founding-vendors?src=meta_ads");
ok("Founding CTA starts the builder", (await regress.p.locator('a[href^="/become-a-vendor/start?src=meta_ads"]').count()) > 0);
// Short landing (A/B arm): one screen, one button straight into the builder.
const short = await device();
await go(short.p, "/become-a-vendor?v=short&src=instagram_dm");
ok("Short landing: one main button on the first screen", await short.p.locator("a", { hasText: "Create my free listing" }).first().isVisible() && (await short.p.locator("#terms-heading").count()) === 0);
ok("Short landing remembers its arm", (await short.ctx.cookies()).some((c) => c.name === "evntly_bav" && c.value === "short"));
await short.p.locator("a", { hasText: "Create my free listing" }).first().click();
await short.p.waitForURL(/\/become-a-vendor\/start\?src=instagram_dm/);
await short.p.waitForTimeout(800);
ok("Short landing clicks are tagged short_hero", (await table("funnel_events")).some((e) => e.event === "vendor_cta" && e.detail === "short_hero"));
ok("Builder has no app tab bar (focused)", (await short.p.getByRole("link", { name: "Explore" }).count()) === 0);
await short.ctx.close();
ok("No page errors", errors.length === 0, errors.join(" | "));
await b.close();
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
