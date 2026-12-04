// "Send an Evntly quote" links, end to end on the isolated stack (mock
// Supabase; every non-local request is aborted). Synthetic accounts only.
//   MOCK_PORT=54420 QA_APP_ORIGIN=http://localhost:3120 node tests/e2e/mock-supabase.mjs   (fresh per run)
//   app on :3120 with QUOTE_LINKS=pilot (plus the usual mock env from README.md)
//   QA_BASE=http://localhost:3120 QA_MOCK=http://127.0.0.1:54420 node tests/e2e/quote-link.mjs <screenshot dir>
// Journeys (spec §10): vendor creates a link → customer opens it signed out →
// taps the profile link and goes Back (no Meta request carries the token) →
// signs up → accepts → vendor sees Accepted; a preview-bot GET (and HEAD)
// doesn't count as a view; a withdrawn link shows its message; a second
// claim fails.
import { mkdirSync } from "node:fs";
const { chromium } = await import(new URL("../../.claude/skills/reverse-engineer-app/scripts/node_modules/playwright-core/index.mjs", import.meta.url).href);
const out = process.argv[2] ?? "/tmp";
mkdirSync(out, { recursive: true });
const BASE = process.env.QA_BASE ?? "http://localhost:3120", MOCK = process.env.QA_MOCK ?? "http://127.0.0.1:54420";
const ALLOWED = new RegExp(`^(${BASE}|${MOCK})/`.replaceAll(".", "\\."));
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const results = [];
const ok = (name, pass, detail = "") => results.push(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const json = async (path) => (await fetch(MOCK + path)).json();
await fetch(`${MOCK}/__qa/app-origin?url=${encodeURIComponent(new URL(BASE).origin)}`).catch(() => {});

const b = await chromium.launch({ channel: "chrome" });
const blocked = [];
async function phone(email) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: SAFARI });
  await ctx.route("**/*", (r) => {
    if (ALLOWED.test(r.request().url())) return r.continue();
    blocked.push(r.request().url());
    return r.abort();
  });
  // Every account (including the customer who signs up mid-journey) has seen the welcome tour:
  // on a phone it opens as a modal and hides the page from the test.
  await ctx.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) { return String(k).startsWith("evntly-onboarding-v1:") ? "skipped" : get.call(this, k); };
  });
  await ctx.addInitScript(() => {
    // Allow ad measurement, so a pixel that loaded would show up as a blocked request.
    document.cookie = "evntly_ad_consent=granted; path=/";
    document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "nextjs-portal{display:none!important}"; document.head.appendChild(st); });
  });
  if (email) {
    const { access_token, user } = await json(`/__qa/token?email=${encodeURIComponent(email)}`);
    const session = { access_token, refresh_token: "qa-refresh", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, user };
    await ctx.addCookies([{ name: "sb-127-auth-token", value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"), domain: new URL(BASE).hostname, path: "/" }]);
  }
  const p = await ctx.newPage();
  return { ctx, p };
}
const settle = async (p) => { await p.waitForLoadState("networkidle").catch(() => {}); await p.waitForTimeout(500); };
const go = async (p, path) => { const r = await p.goto(path.startsWith("http") ? path : BASE + path, { waitUntil: "load" }); await settle(p); return r; };

/** Vendor: Quotes → form → link. Returns the link URL. */
async function createLink(p, firstName) {
  await go(p, "/vendor-dashboard/quotes");
  await p.getByRole("button", { name: "Send a quote to your own enquiry" }).click();
  await p.locator("#ql-name").fill(firstName);
  await p.locator("#ql-type").fill("Wedding");
  const d = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  await p.locator("#ql-date").fill(d);
  await p.locator("#ql-suburb").fill("Mosman");
  await p.locator("#ql-guests").fill("120");
  await p.locator("#ql-amount").fill("1800");
  await p.getByRole("button", { name: "Create quote link" }).click();
  const input = p.getByRole("textbox", { name: "Quote link" });
  await input.waitFor({ timeout: 15000 });
  return input.inputValue();
}

const vendor = await json("/__qa/quote-link-vendor");
const V = await phone(vendor.email);

// 1. Vendor creates a link ----------------------------------------------------
let link = "";
try {
  link = await createLink(V.p, "Jess");
  await V.p.screenshot({ path: `${out}/vendor-link-created.png` });
} catch (e) {
  ok("Vendor creates a quote link", false, String(e).slice(0, 160));
}
const token = link.match(/\/q\/([A-Za-z0-9_-]{43})$/)?.[1];
ok("Vendor creates a quote link from Quotes", !!token, link);
const local = token ? `${BASE}/q/${token}` : "";
const state = await json("/__qa/quote-links");
ok("Only the token's hash is stored", state.links.length === 1 && /^[0-9a-f]{64}$/.test(state.links[0].token_hash) && !JSON.stringify(state).includes(token ?? "missing"));
ok("No customer email or phone in the stored link", !Object.keys(state.links[0] ?? {}).some((k) => /email|phone/.test(k)));

// 2. Preview bots and HEAD don't count ---------------------------------------
if (token) {
  const bot = await fetch(local, { headers: { "user-agent": "WhatsApp/2.24.1.78 i" } });
  const html = await bot.text();
  await fetch(local, { method: "HEAD", headers: { "user-agent": SAFARI } });
  await fetch(local, { headers: { "user-agent": "facebookexternalhit/1.1 Facebot Twitterbot/1.0" } });
  const after = (await json("/__qa/quote-links")).links[0];
  ok("Preview-bot GETs and HEAD don't count as views", after.view_count === 0 && !after.first_viewed_at, `views ${after.view_count}`);
  ok("The page is noindex and sends no Referer", bot.headers.get("referrer-policy") === "no-referrer" && /noindex/.test(bot.headers.get("x-robots-tag") ?? "") && /noindex/.test(html));
  ok("Opening the page changes nothing", after.status === "active");
}

// 3. Customer opens it signed out, signs up, accepts --------------------------
const customerEmail = `qa-ql-jess-${Date.now().toString(36)}@example.test`;
const C = await phone(null);
if (token) {
  const blockedBefore = blocked.length; // blocked is shared by every context; only count the quote page's own requests
  await go(C.p, local);
  ok("Signed out: the quote shows without an account", (await C.p.getByRole("heading", { name: "Quote for Jess" }).count()) === 1 && /\$1,800/.test(await C.p.locator("main").innerText()));
  await C.p.screenshot({ path: `${out}/customer-quote-signed-out.png`, fullPage: true });
  const viewed = (await json("/__qa/quote-links")).links[0];
  ok("A person's browser counts as a view", viewed.view_count === 1 && !!viewed.first_viewed_at, `views ${viewed.view_count}`);
  ok("Nothing went to Meta from the quote page", !blocked.slice(blockedBefore).some((u) => /facebook|fbevents/.test(u)), blocked.slice(blockedBefore).filter((u) => /facebook/.test(u)).join(" "));

  // B1: the profile link is a full page load (the pixel may load there), then
  // Back to the quote. No Meta request may carry the token, before or after.
  const sentToMeta = () => blocked.filter((u) => /facebook|fbevents|fbcdn|meta\.com|instagram/i.test(u));
  await C.p.getByRole("link", { name: "See their profile" }).click();
  await C.p.waitForURL((u) => u.pathname.startsWith("/vendor/"), { timeout: 15000 }).catch(() => {});
  await settle(C.p);
  ok("The profile link leaves the quote page with ?src=quote_link", new URL(C.p.url()).pathname.startsWith("/vendor/") && new URL(C.p.url()).searchParams.get("src") === "quote_link", C.p.url());
  await C.p.goBack({ waitUntil: "load" });
  await settle(C.p);
  ok("Back returns to the quote", new URL(C.p.url()).pathname === `/q/${token}`, C.p.url());
  const metaWithToken = sentToMeta().filter((u) => u.includes(token) || u.includes(encodeURIComponent(`/q/${token}`)));
  ok("Profile and Back: no Meta request contains the token", metaWithToken.length === 0, metaWithToken.join(" ").slice(0, 200));
  ok("Profile and Back: no Meta request sent from the quote page", !sentToMeta().some((u) => /%2Fq%2F|\/q\//i.test(u)), sentToMeta().join(" ").slice(0, 200));

  await C.p.getByText("Accept quote", { exact: true }).click();
  await C.p.waitForURL("**/signup**");
  ok("Accept asks to sign up and returns to the same quote", new URL(C.p.url()).searchParams.get("next") === `/q/${token}`);
  await fetch(`${MOCK}/__qa/oauth-as?email=${encodeURIComponent(customerEmail)}`);
  await C.p.getByRole("button", { name: /Google/ }).first().click();
  await C.p.waitForURL((u) => u.pathname === `/q/${token}`, { timeout: 20000 }).catch(() => {});
  await settle(C.p);
  ok("After signing up the customer is back on the quote", new URL(C.p.url()).pathname === `/q/${token}`, C.p.url());
  await C.p.getByRole("button", { name: "Accept and request booking" }).click();
  await C.p.getByText("Quote accepted").waitFor({ timeout: 15000 }).catch(() => {});
  ok("One more tap accepts it", (await C.p.getByText("Quote accepted").count()) === 1);
  await C.p.screenshot({ path: `${out}/customer-accepted.png` });
  const s = await json("/__qa/quote-links");
  const q = s.quotes[0];
  ok("A quote request with origin vendor_link / share_source quote_link, accepted", !!q && q.origin === "vendor_link" && q.share_source === "quote_link" && q.status === "accepted", q ? `${q.origin}/${q.share_source}/${q.status}` : "none");

  await go(V.p, "/vendor-dashboard/quotes");
  ok("The vendor sees Accepted", /Accepted/.test(await V.p.locator("section[aria-labelledby='quote-links']").innerText()));
  await V.p.screenshot({ path: `${out}/vendor-sees-accepted.png`, fullPage: true });
}

// 4. A second claim fails -----------------------------------------------------
const other = await phone("qa-customer@example.test");
if (token) {
  await go(other.p, local);
  ok("A second account can't use a claimed link", (await other.p.getByRole("heading", { name: "This quote has already been saved" }).count()) === 1);
}

// 5. A withdrawn link shows its message --------------------------------------
try {
  const second = await createLink(V.p, "Sam");
  await V.p.getByRole("button", { name: "Done" }).click();
  await settle(V.p);
  await V.p.getByRole("button", { name: "Withdraw" }).first().click();
  await V.p.getByRole("button", { name: "Withdraw" }).first().click();
  await settle(V.p);
  const t2 = second.match(/\/q\/([A-Za-z0-9_-]{43})$/)?.[1];
  await go(other.p, `${BASE}/q/${t2}`);
  ok("A withdrawn link says so and links to the profile", (await other.p.getByRole("heading", { name: "This quote has been withdrawn" }).count()) === 1 && (await other.p.getByRole("link", { name: /profile/ }).count()) > 0);
  await other.p.screenshot({ path: `${out}/withdrawn.png` });
} catch (e) {
  ok("A withdrawn link says so", false, String(e).slice(0, 160));
}

ok("No quote token in any request that left the stack", !blocked.some((u) => token && u.includes(token)));
await b.close();
const passed = results.filter((r) => r.startsWith("PASS")).length;
console.log([...results, "", `${passed}/${results.length} passed`].join("\n"));
process.exit(passed === results.length ? 0 : 1);
