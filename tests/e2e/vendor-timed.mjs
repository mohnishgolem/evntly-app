// Self-serve vendor journey, start to "submitted for review", counted the way
// a vendor experiences it: screens, taps, characters typed and words on
// screen, plus an estimated phone time. Isolated stack only (mock Supabase;
// every non-local request aborted), phone-sized Chrome.
//   node tests/e2e/mock-supabase.mjs        (fresh per run)
//   isolated dev server on :3100 (see README)
//   QA_MOCK=http://127.0.0.1:54431 node tests/e2e/vendor-timed.mjs [screenshot dir]
//
// Estimated time = 2 s per tap + 0.4 s per character typed on a phone
// + 20 s to pick a photo + 30 s to open the email and read the code.
// Reading time isn't included: it's shown as words on screen instead.
const { chromium } = await import(new URL("../../.claude/skills/reverse-engineer-app/scripts/node_modules/playwright-core/index.mjs", import.meta.url).href);
const out = process.argv[2] ?? "/tmp";
const BASE = process.env.QA_BASE ?? "http://localhost:3100", MOCK = process.env.QA_MOCK ?? "http://127.0.0.1:54399";
const ALLOWED = new RegExp(`^(${BASE}|${MOCK})/`.replaceAll(".", "\\."));
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const table = async (t) => (await fetch(`${MOCK}/rest/v1/${t}`)).json();

const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE });
await ctx.route("**/*", (r) => (ALLOWED.test(r.request().url()) ? r.continue() : r.abort()));
await ctx.addInitScript(() => {
  document.cookie = "evntly_ad_consent=denied; path=/";
  document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "nextjs-portal{display:none!important}"; document.head.appendChild(st); });
});
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));

let taps = 0, typed = 0;
const screens = [];
const t0 = performance.now();
let paused = 0;
const words = async () => (await p.locator("main").first().innerText().catch(() => p.locator("body").innerText())).split(/\s+/).filter(Boolean).length;
const screen = async (name) => {
  const t = performance.now();
  await p.waitForTimeout(300);
  screens.push({ screen: name, words: await words() });
  await p.screenshot({ path: `${out}/timed-${String(screens.length).padStart(2, "0")}-${name}.png` });
  paused += performance.now() - t;
};
const tap = async (loc) => { taps++; await loc.click(); };
const type = async (loc, text) => { typed += text.length; await loc.fill(text); };
const cont = async () => { await tap(p.getByRole("button", { name: /^(Continue|Skip for now)$/ })); await p.waitForTimeout(400); };
const email = `qa-timed-${Date.now()}@example.test`;

await p.goto(`${BASE}/become-a-vendor?v=short&src=instagram_dm`, { waitUntil: "networkidle" });
await screen("landing");
await tap(p.locator("a", { hasText: "Create my free listing" }).first());
await p.waitForURL(/\/become-a-vendor\/start/);
await screen("category");
await tap(p.getByRole("button", { name: "Photographer" }));
await p.waitForTimeout(500);
await screen("name");
await type(p.getByPlaceholder("e.g. Harbourlight Photography"), "Lens Studio");
await cont();
await screen("location");
await type(p.locator("#vj-city"), "Mosman");
await p.keyboard.press("Escape");
await cont();
await screen("events");
await tap(p.getByRole("button", { name: "Wedding" }));
await tap(p.getByRole("button", { name: "Birthday" }));
await cont();
await screen("pricing");
await tap(p.getByRole("radio", { name: /Starting from/ }));
await type(p.locator("#vj-price"), "900");
await cont();
await screen("about");
// The description is prepared from their answers; they keep it as is.
await cont();
await screen("packages");
const prefilled = await p.locator("#vj-pkg-0").inputValue();
await cont();
await screen("review");
await tap(p.locator("a, button", { hasText: "Save my listing" }).first());
await p.waitForURL("**/become-a-vendor/sign-in");
await p.locator("#code-email").waitFor();
await screen("sign-in");
await type(p.locator("#code-email"), email);
const terms = p.getByRole("checkbox", { name: /Terms/ });
if (await terms.count()) await tap(terms);
await tap(p.getByRole("button", { name: "Email me a code" }));
await p.locator("#email-code").waitFor();
await screen("code");
const { code } = await (await fetch(`${MOCK}/__qa/otp?email=${encodeURIComponent(email)}`)).json();
await type(p.locator("#email-code"), code);
await p.waitForURL("**/become-a-vendor/save", { timeout: 20000 });
await p.getByRole("button", { name: /Save my listing/ }).waitFor();
await screen("agreement");
await tap(p.getByRole("checkbox", { name: /Vendor Service Agreement/ }));
await tap(p.getByRole("button", { name: /Save my listing/ }));
await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 20000 });
await p.waitForTimeout(800);
await screen("finish");
taps++; // choosing the photo
await p.locator('input[type="file"]').first().setInputFiles(new URL("../../public/images/hero-sydney.jpg", import.meta.url).pathname);
await p.waitForTimeout(2500);
const submit = p.getByRole("button", { name: /Submit for review/ }).first();
await submit.waitFor({ timeout: 10000 });
await tap(submit);
await p.waitForTimeout(2500);
await screen("submitted");

const submitted = (await table("funnel_events")).some((e) => e.event === "listing_submitted");
const machineMs = Math.round(performance.now() - t0 - paused);
const estimate = Math.round(taps * 2 + typed * 0.4 + 20 + 30);
console.table(screens);
console.log(JSON.stringify({ submitted, prefilled_package_price: prefilled, screens: screens.length, taps, typed_chars: typed, words_on_screens: screens.reduce((n, s) => n + s.words, 0), machine_ms: machineMs, estimated_phone_seconds: estimate, page_errors: errors }, null, 2));
await b.close();
