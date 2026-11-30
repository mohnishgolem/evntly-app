// Claim of a prepared listing: every sign-in method in Instagram's and
// Facebook's in-app browsers, the in-app quirks, and whether the claim
// survives redirects, other devices, closed tabs and expired sessions.
// Isolated stack only (mock Supabase; every non-local request aborted).
//   MOCK_PORT=54410 node tests/e2e/mock-supabase.mjs        (fresh per run)
//   app on :3110 with PASSWORDLESS_VENDOR_SIGNIN=on CLAIM_THREE_SCREENS=on
//   QA_BASE=http://localhost:3110 QA_MOCK=http://127.0.0.1:54410 node tests/e2e/claim-auth.mjs <screenshot dir>
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
const { chromium } = await import(new URL("../../.claude/skills/reverse-engineer-app/scripts/node_modules/playwright-core/index.mjs", import.meta.url).href);
const out = process.argv[2] ?? "/tmp";
mkdirSync(out, { recursive: true });
const BASE = process.env.QA_BASE ?? "http://localhost:3110", MOCK = process.env.QA_MOCK ?? "http://127.0.0.1:54410";
const ALLOWED = new RegExp(`^(${BASE}|${MOCK})/`.replaceAll(".", "\\."));
const DEV_ONLY = /Failed to execute 'measure' on 'Performance': .* cannot have a negative time stamp/;

const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const IOS_WEBVIEW = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const UA = {
  safari: SAFARI,
  instagram: `${IOS_WEBVIEW} Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_5; en_AU; en-AU; scale=3.00; 1179x2556; 657412345)`,
  facebook: `${IOS_WEBVIEW} [FBAN/FBIOS;FBAV/489.0.0.41.109;FBBV/654321;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.5;FBSS/3;FBCR/;FBID/phone;FBLC/en_AU;FBOP/5]`,
};

// Tell the mock where this app runs, so the mocked Google round trip returns
// here and not to https://evntlyapp.com (SITE_URL, which the browser blocks).
const origin = await (await fetch(`${MOCK}/__qa/app-origin?url=${encodeURIComponent(new URL(BASE).origin)}`)).json().catch(() => ({}));
if (origin.appOrigin !== new URL(BASE).origin) {
  console.error(`The mock at ${MOCK} doesn't support /__qa/app-origin: restart it with QA_APP_ORIGIN=${new URL(BASE).origin}`);
}
const results = [];
const ok = (name, pass, detail = "") => results.push({ name, pass: !!pass, detail });
const errors = [];
const b = await chromium.launch({ channel: "chrome" });

async function device(kind) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA[kind] });
  await ctx.route("**/*", (r) => (ALLOWED.test(r.request().url()) ? r.continue() : r.abort()));
  await ctx.addInitScript(() => {
    document.cookie = "evntly_ad_consent=denied; path=/";
    document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "nextjs-portal{display:none!important}"; document.head.appendChild(st); });
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => !DEV_ONLY.test(e.message) && errors.push(`${kind}: ${e.message.slice(0, 160)}`));
  return { ctx, p };
}
// Server-component redirects can finish on the client after "load": settle first.
const settle = async (p) => { await p.waitForLoadState("networkidle").catch(() => {}); await p.waitForTimeout(400); };
const go = async (p, path) => { await p.goto(path.startsWith("http") ? path : BASE + path, { waitUntil: "load" }); await settle(p); };
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png` });
const json = async (path) => (await fetch(MOCK + path)).json();

/** A prepared draft (no owner email unless given). Returns its claim token and name. */
async function prepare(tag, { email = null, emailSource = null } = {}) {
  const token = randomBytes(32).toString("base64url");
  const name = `QA Studio ${tag} ${Date.now().toString(36)}`;
  await fetch(`${MOCK}/rest/v1/vendor_listing_drafts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: randomUUID(), token_hash: createHash("sha256").update(token).digest("hex"), origin: "assisted",
      email, email_source: emailSource,
      permission_note: "QA fixture: owner said yes", permission_at: new Date().toISOString(),
      data: { serviceType: "photographer", businessName: name, city: "Mosman", eventTypes: ["Wedding"], pricingModel: "from", basePrice: 900, bio: "Candid wedding photography.", packages: [] },
      expires_at: new Date(Date.now() + 864e6).toISOString(), claimed_at: null, revoked_at: null, claim_opened_at: null, updated_at: new Date().toISOString(),
    }),
  });
  return { token, name };
}
const newEmail = (tag) => `qa-${tag}-${Date.now().toString(36)}@example.test`;

/** Claim page → "Looks right" → sign-in page. */
async function toSignIn(p, token) {
  await go(p, `/become-a-vendor/claim/${token}`);
  await p.getByRole("button", { name: /Looks right: save it as mine/ }).click();
  await p.waitForURL("**/become-a-vendor/sign-in");
  await p.locator("#code-email").waitFor();
}
/** Sign-in page: email, Terms, send. Returns the mock inbox entry. */
async function requestCode(p, email) {
  await p.locator("#code-email").fill(email);
  await p.getByRole("checkbox", { name: /Terms/ }).click();
  await p.getByRole("button", { name: "Email me a code" }).click();
  await p.locator("#email-code").waitFor();
  return json(`/__qa/otp?email=${encodeURIComponent(email)}`);
}
async function typeCode(p, code) {
  await p.locator("#email-code").fill(code);
  await p.waitForURL((u) => !u.pathname.endsWith("/sign-in"), { timeout: 20000 });
  await settle(p);
}
/** What the save page shows: the draft (Save button), "couldn't find", or the wrong-email screen. */
async function saveState(p) {
  if (!p.url().includes("/become-a-vendor/save")) return `elsewhere:${new URL(p.url()).pathname}`;
  if (await p.getByRole("button", { name: /Save my listing/ }).count()) return "draft";
  if (await p.getByText(/Use the email we prepared it for/).count()) return "wrong-email";
  if (await p.getByText(/couldn.t find your draft/).count()) return "not-found";
  return "unknown";
}
/** The email's button, opened on page p (another device or browser): /auth/confirm → Continue. */
async function openEmailButton(p, inbox) {
  const link = new URL("/auth/confirm", BASE);
  link.searchParams.set("token_hash", inbox.token_hash);
  link.searchParams.set("type", "email");
  link.searchParams.set("redirect_to", inbox.redirect_to);
  await go(p, link.toString());
  await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/auth/"), { timeout: 20000 });
  await settle(p);
}
const draftNameShown = async (p, name) => (await p.getByText(name).count()) > 0;

// ── 1. Every method in the in-app browsers ─────────────────────────────
for (const kind of ["instagram", "facebook"]) {
  const { ctx, p } = await device(kind);
  const { token, name } = await prepare(kind);
  await toSignIn(p, token);
  const googleShown = (await p.getByRole("button", { name: /Continue with Google/ }).count()) > 0;
  const iabNote = (await p.getByText(/doesn.t work inside Instagram or Facebook/).count()) > 0;
  ok(`${kind}: Google hidden in the in-app browser (Google blocks it there)`, !googleShown);
  ok(`${kind}: no Apple button (not enabled in Supabase; APPLE_SIGN_IN_ENABLED=false)`, (await p.getByRole("button", { name: /Apple/ }).count()) === 0);
  void iabNote;
  await shot(p, `${kind}-sign-in`);
  const inbox = await requestCode(p, newEmail(kind));
  await typeCode(p, inbox.code);
  ok(`${kind}: email code signs in and lands on the save page with the draft`, (await saveState(p)) === "draft" && (await draftNameShown(p, name)), await saveState(p));
  await shot(p, `${kind}-save-after-code`);
  await ctx.close();
}

// ── 2. Google (mocked round trip) where it's offered ───────────────────
{
  const { ctx, p } = await device("safari");
  const { token, name } = await prepare("google");
  await fetch(`${MOCK}/__qa/oauth-as?email=${encodeURIComponent(newEmail("google"))}`);
  await toSignIn(p, token);
  ok("safari: Google is offered outside the in-app browsers", (await p.getByRole("button", { name: /Continue with Google/ }).count()) === 1);
  await p.getByRole("button", { name: /Continue with Google/ }).click();
  await p.waitForURL("**/become-a-vendor/save", { timeout: 20000 });
  await p.waitForLoadState("load");
  ok("safari: Google round trip (authorize → /auth/callback → continue) keeps the claim", (await saveState(p)) === "draft" && (await draftNameShown(p, name)), await saveState(p));
  await shot(p, "safari-save-after-google");
  await ctx.close();
}

// ── 3. "Open in browser" from the in-app browser ───────────────────────
{
  // (a) from the claim page: the URL holds the claim token, so the browser gets the claim.
  const { token, name } = await prepare("oib-claim");
  const iab = await device("instagram");
  await go(iab.p, `/become-a-vendor/claim/${token}`);
  const safari = await device("safari");
  await toSignIn(safari.p, token); // same URL, opened in Safari
  const inbox = await requestCode(safari.p, newEmail("oib-claim"));
  await typeCode(safari.p, inbox.code);
  ok("open in browser from the claim page: Safari continues the claim", (await saveState(safari.p)) === "draft" && (await draftNameShown(safari.p, name)));
  await iab.ctx.close();
  await safari.ctx.close();
}
{
  // (b) from the sign-in page: the URL holds no token and Safari has no cookie.
  const { token, name } = await prepare("oib-signin");
  const iab = await device("instagram");
  await toSignIn(iab.p, token);
  const safari = await device("safari");
  await go(safari.p, "/become-a-vendor/sign-in");
  const knowsDraft = await draftNameShown(safari.p, name);
  const inbox = await requestCode(safari.p, newEmail("oib-signin"));
  await typeCode(safari.p, inbox.code);
  const state = await saveState(safari.p);
  ok("open in browser from the sign-in page: claim NOT carried (no token in URL, no cookie) [known gap]", !knowsDraft && state !== "draft", state);
  await shot(safari.p, "oib-from-sign-in-safari");
  await iab.ctx.close();
  await safari.ctx.close();
}
{
  // (c) code requested in the in-app browser, the email's button tapped in Safari.
  const { token, name } = await prepare("oib-link");
  const iab = await device("facebook");
  await toSignIn(iab.p, token);
  const email = newEmail("oib-link");
  const inbox = await requestCode(iab.p, email);
  const safari = await device("safari");
  await openEmailButton(safari.p, inbox);
  ok("email button opened in Safari (outside the in-app browser): claim follows (sealed handoff)", (await saveState(safari.p)) === "draft" && (await draftNameShown(safari.p, name)), await saveState(safari.p));
  await shot(safari.p, "email-button-in-safari");
  await iab.ctx.close();
  await safari.ctx.close();
}

// ── 4. Cookies cleared mid-flow (in-app browsers do this) ──────────────
{
  const { token, name } = await prepare("cookies");
  const { ctx, p } = await device("facebook");
  await toSignIn(p, token);
  const inbox = await requestCode(p, newEmail("cookies"));
  await ctx.clearCookies();
  await typeCode(p, inbox.code);
  ok("cookies cleared after the code was sent: claim restored on sign-in (handoff in the form's next)", (await saveState(p)) === "draft" && (await draftNameShown(p, name)), await saveState(p));
  await ctx.close();
}

// ── 5. Second device, same verified email ──────────────────────────────
{
  const email = newEmail("second");
  const { token, name } = await prepare("second-owner", { email, emailSource: "owner_provided" });
  const a = await device("instagram");
  await toSignIn(a.p, token);
  const bdev = await device("safari"); // the owner's laptop: no cookie, never saw the link
  await go(bdev.p, "/become-a-vendor/sign-in");
  const inbox = await requestCode(bdev.p, email);
  await typeCode(bdev.p, inbox.code);
  ok("second device, owner's own email: claim found by verified email", (await saveState(bdev.p)) === "draft" && (await draftNameShown(bdev.p, name)), await saveState(bdev.p));
  await a.ctx.close();
  await bdev.ctx.close();
}
{
  const { token, name } = await prepare("second-noemail");
  const email = newEmail("second-noemail");
  const a = await device("instagram");
  await toSignIn(a.p, token);
  const bdev = await device("safari");
  await go(bdev.p, "/become-a-vendor/sign-in");
  const inbox = await requestCode(bdev.p, email);
  await typeCode(bdev.p, inbox.code);
  const before = await saveState(bdev.p);
  ok("second device, draft without an owner email, before any save: NOT found there (by design: link/cookie only) [known gap]", before !== "draft", before);
  // After the claim is saved on device A, the account holds it everywhere.
  const ia = await requestCode(a.p, email);
  await typeCode(a.p, ia.code);
  await a.p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
  if (await a.p.locator("#save-abn").count()) await a.p.locator("#save-abn").fill("53004085616");
  await a.p.getByRole("button", { name: /Save my listing/ }).click();
  await a.p.waitForURL("**/vendor-dashboard/finish**", { timeout: 20000 });
  await go(bdev.p, "/become-a-vendor/save");
  await bdev.p.getByRole("heading", { name: /Finish your listing/ }).waitFor({ timeout: 15000 }).catch(() => {});
  ok("second device after saving on the first: lands on the saved listing (finish page)", bdev.p.url().includes("/vendor-dashboard/finish") && (await draftNameShown(bdev.p, name)), bdev.p.url());
  await a.ctx.close();
  await bdev.ctx.close();
}

// ── 6. Closing the tab mid-flow and coming back ─────────────────────────
{
  const { token, name } = await prepare("closetab");
  const { ctx, p } = await device("instagram");
  await toSignIn(p, token);
  await requestCode(p, newEmail("closetab"));
  await p.close(); // closed before typing the code
  const p2 = await ctx.newPage();
  await go(p2, "/become-a-vendor/start?review=1"); // reopening Evntly later
  const remembered = await draftNameShown(p2, name);
  await go(p2, "/become-a-vendor/sign-in");
  const heading = await p2.locator("h1").innerText();
  const inbox = await requestCode(p2, newEmail("closetab-2"));
  await typeCode(p2, inbox.code);
  ok("closed tab mid-flow: the draft is still on this browser and the claim continues", remembered && heading.includes(name) && (await saveState(p2)) === "draft", heading);
  await ctx.close();
}

// ── 7. Expired session ──────────────────────────────────────────────────
{
  const { token, name } = await prepare("expired");
  const email = newEmail("expired");
  const { ctx, p } = await device("facebook");
  await toSignIn(p, token);
  let inbox = await requestCode(p, email);
  await typeCode(p, inbox.code);
  const signedIn = (await saveState(p)) === "draft";
  const keep = (await ctx.cookies()).filter((c) => !c.name.startsWith("sb-"));
  await ctx.clearCookies();
  await ctx.addCookies(keep); // session gone, draft cookie kept
  await go(p, "/become-a-vendor/save");
  const toSignInAgain = p.url().includes("/become-a-vendor/sign-in") && (await p.locator("h1").innerText()).includes(name);
  inbox = await requestCode(p, email);
  await typeCode(p, inbox.code);
  ok("expired session before saving: sign in again, same claim", signedIn && toSignInAgain && (await saveState(p)) === "draft", p.url());
  await p.getByRole("checkbox", { name: /Vendor Service Agreement/ }).click();
  if (await p.locator("#save-abn").count()) await p.locator("#save-abn").fill("53004085616");
  await p.getByRole("button", { name: /Save my listing/ }).click();
  await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 20000 });
  await ctx.clearCookies(); // session AND draft cookie gone after saving
  await go(p, "/become-a-vendor/sign-in");
  inbox = await requestCode(p, email);
  await typeCode(p, inbox.code);
  await p.getByRole("heading", { name: /Finish your listing/ }).waitFor({ timeout: 15000 }).catch(() => {});
  ok("expired session after saving (all cookies gone): sign in, back on the saved listing", p.url().includes("/vendor-dashboard/finish") && (await draftNameShown(p, name)), p.url());
  await ctx.close();
}

// ── 8. The email's code or button on another device ─────────────────────
{
  const { token, name } = await prepare("code-other");
  const email = newEmail("code-other");
  const phone = await device("instagram");
  await toSignIn(phone.p, token);
  const inbox = await requestCode(phone.p, email);
  // The person reads the email on a laptop and types the code back on the phone: always works.
  await typeCode(phone.p, inbox.code);
  ok("code read on another device, typed where the claim was opened: works", (await saveState(phone.p)) === "draft" && (await draftNameShown(phone.p, name)));
  await phone.ctx.close();
}
{
  const { token, name } = await prepare("button-other");
  const email = newEmail("button-other");
  const phone = await device("instagram");
  await toSignIn(phone.p, token);
  const inbox = await requestCode(phone.p, email);
  const laptop = await device("safari");
  await openEmailButton(laptop.p, inbox);
  ok("email button tapped on another device: signed in there with the claim (sealed handoff)", (await saveState(laptop.p)) === "draft" && (await draftNameShown(laptop.p, name)), await saveState(laptop.p));
  const forged = await device("safari"); // someone else's account can't use that link's handoff
  const otherEmail = newEmail("intruder");
  await go(forged.p, "/become-a-vendor/sign-in");
  const own = await requestCode(forged.p, otherEmail);
  await typeCode(forged.p, own.code);
  await go(forged.p, new URL(inbox.redirect_to).searchParams.get("next"));
  ok("the handoff only opens for the email the code was sent to", (await saveState(forged.p)) !== "draft" || !(await draftNameShown(forged.p, name)), await saveState(forged.p));
  await phone.ctx.close();
  await laptop.ctx.close();
  await forged.ctx.close();
}

ok("no page errors", errors.length === 0, errors.join(" | "));
await b.close();
writeFileSync(`${out}/claim-auth-results.json`, JSON.stringify(results, null, 2));
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
