// Phase 4c on HOSTED STAGING, end to end: a recovery pack row with research
// columns (Instagram-only vendor) → queue → research preview → confirm →
// claim link (scripts/discovery/research-stage.run.ts, the admin workflow
// functions) → a synthetic owner claims on a phone browser and sees the
// researched ABN, service areas and packages, with no prices.
//   node tests/e2e/real-supabase/research-prep-hosted.mjs <shots dir> <preview URL>
//   env: PLAYWRIGHT_CORE, QA_DB_URL (staging only), QA_SERVICE_ROLE_KEY, VERCEL_BYPASS_SECRET
import { execSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const { webkit } = await import(process.env.PLAYWRIGHT_CORE);
const ROOT = path.resolve(new URL("../../..", import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? "research-prep-hosted");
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
const email = `rp-${run}@example.com`;
const name = `Lumen Lens QA ${run}`;

// ── Admin side ─────────────────────────────────────────────────────────────
const prospectId = sql(
  `insert into public.vendor_prospects (business_name, category, suburb, instagram, stage, consent_basis, source_url, notes)
   values ('${name}', 'Photographer', 'Parramatta', '@lumen_qa_${run}', 'interested', 'none', 'https://www.instagram.com/lumen_qa_${run}/', 'QA research prep ${run}') returning id`,
);
const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
const pack = path.join(out, `pack-${run}.csv`);
writeFileSync(
  pack,
  [
    "order,section,business,prospect_id,permission_class,evidence,channel,path,category_id,suburb,events,instagram_website,owner_words,about,service_areas,abn,abn_name,abn_source,packages,sources,message_1,message_2",
    [1, "1. Closest to live", `${name} (Ari QA)`, prospectId, "A1", `IG 2 Dec 15:56: "Yes please, prepare it"`, "IG", `live email-matched draft: ${email} (owner gave it)`, "photographer", "Parramatta", "Wedding, Birthday", `@lumen_qa_${run}`, "",
      "Relaxed wedding and birthday photography around Western Sydney, with natural photos of families and friends.",
      "Parramatta; Penrith; Hills District", "51 824 753 556", "LUMEN LENS PTY LTD", "ABN Lookup",
      "Wedding day: 8 hours, online gallery | Birthday party: 2 hours, 50 edited photos | Mini shoot from $250",
      `https://www.instagram.com/lumen_qa_${run}/; https://abr.business.gov.au/ABN/View?abn=51824753556`,
      "Great! I've prepared your Evntly profile from your page. Here it is (only you can see it): [CLAIM LINK]",
      "Tap Claim, type the 6-digit code we email you, check the details, add a photo and tap Submit."]
      .map(cell)
      .join(","),
  ].join("\n"),
);
const adminOut = path.join(out, `admin-${run}.json`);
const t0 = Date.now();
const child = spawnSync("npx", ["vitest", "run", "--config", "scripts/discovery/vitest.config.ts", "scripts/discovery/research-stage.run.ts"], {
  cwd: ROOT,
  env: { ...process.env, QA_SUPABASE_URL: API, NEXT_PUBLIC_SUPABASE_URL: API, QA_BASE: BASE, ADMIN_ID: ADMIN, PROSPECT_ID: prospectId, PACK_CSV: pack, OUT: adminOut },
  encoding: "utf8",
});
let admin = null;
try {
  admin = JSON.parse(readFileSync(adminOut, "utf8"));
} catch {
  console.log(child.stdout.slice(-3000), child.stderr.slice(-2000));
}
ok("admin side: import → preview → confirm → link", !!admin?.link, admin ? `${(admin.ms / 1000).toFixed(1)} s machine time` : "failed");
if (admin) {
  const r = admin.storedResearch;
  ok("research saved on the queue row", r?.serviceAreas?.length === 3 && r?.abn?.abn === "51824753556" && r?.sources?.length === 2);
  ok("the priced package was refused at import", r?.packages?.length === 2 && admin.checkErrors.some((e) => /package with a price/.test(e)));
  const d = admin.savedPreview.data;
  ok("preview description is the researched one", /^Relaxed wedding/.test(d.bio ?? ""));
  ok("preview carries ABN, areas and packages", d.abnCandidate?.abn === "51824753556" && d.serviceAreas?.includes("Hills District") && d.preparedPackages?.length === 2);
  const notes = admin.savedPreview.evidence.filter((e) => e.method === "research_notes");
  ok("every research fact has an https source", notes.length >= 6 && notes.every((e) => e.source_url?.startsWith("https://")), `${notes.length} facts`);
  ok("no price anywhere in the preview", !/\$\s*\d/.test(JSON.stringify(d)));
  ok("messages carry the claim link", admin.messages?.[0]?.includes(admin.link) ?? false);
  const draft = sql(`select coalesce(email,'') || '|' || coalesce(email_source,'') || '|' || (claimed_at is null) from public.vendor_listing_drafts where id = '${admin.draftId}'`);
  ok("draft is unclaimed, on the email the owner gave", draft === `${email}|owner_provided|true`, draft);
}

// ── Vendor side (phone browser) ────────────────────────────────────────────
const browser = await webkit.launch();
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
});
const rr = await fetch(BASE + "/robots.txt", { redirect: "manual", headers: { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } });
const jwt = (rr.headers.get("set-cookie") ?? "").match(/_vercel_jwt=([^;]+)/)?.[1];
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
const go = async (u) => (await p.goto(BASE + u, { waitUntil: "networkidle" }))?.status();

if (admin) {
  try {
    // CLAIM_FIRST=pilot applies to pilot drafts only (as in assisted-prep-hosted).
    sql(`update public.vendor_listing_drafts set campaign = 'claim-first-pilot' where id = '${admin.draftId}'`);
    const claimPath = new URL(admin.link).pathname;
    await go(claimPath);
    const claimText = (await p.locator("body").innerText()).replace(/\s+/g, " ");
    ok("claim page shows the researched description", /Relaxed wedding and birthday photography/.test(claimText));
    await p.screenshot({ path: `${out}/claim-researched.png` });
    await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: false }) });
    const link = await (await fetch(`${API}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "magiclink", email }) })).json();
    await go(`/auth/confirm?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email&next=${encodeURIComponent(claimPath)}`);
    await p.getByRole("button", { name: /Continue/ }).first().click({ noWaitAfter: true });
    await p.waitForURL((u) => !u.pathname.startsWith("/auth/confirm"), { timeout: 30000 });
    await p.waitForLoadState("networkidle");
    await p.locator("form", { hasText: "Claim your profile" }).getByRole("checkbox").first().click();
    await p.getByRole("button", { name: "Claim my profile" }).click();
    await p.waitForURL("**/become-a-vendor/saved", { timeout: 30000 });
    ok("owner claimed it", true);
    const sp = sql(`select provider_id from public.vendor_listing_drafts where id = '${admin.draftId}'`);
    const areas = sql(`select array_to_string(locations_serviced, ';') from public.service_providers where id = '${sp}'`);
    ok("listing service areas are the researched ones", areas.split(";").includes("Penrith") && areas.split(";").includes("Hills District"), areas);
    ok("ABN not saved until the owner confirms it", sql(`select coalesce(abn, '') from public.service_providers where id = '${sp}'`) === "");
    ok("no package created without the owner's price", sql(`select count(*) from public.vendor_packages where provider_id = '${sp}'`) === "0");
    ok("ownership verified by email match", sql(`select coalesce(ownership_method,'') from public.vendor_listing_drafts where id = '${admin.draftId}'`) === "email_match");

    await p.getByText("Finish my profile", { exact: true }).click();
    await p.waitForURL("**/vendor-dashboard/finish**", { timeout: 30000 });
    await p.locator("#finish-abn").waitFor({ timeout: 20000 });
    ok("ABN field pre-filled with the researched ABN", (await p.locator("#finish-abn").inputValue()).replace(/\D/g, "") === "51824753556");
    const note = (await p.locator("#abn").innerText()).replace(/\s+/g, " ");
    ok("ABN note names the registered name and asks them to check", /LUMEN LENS PTY LTD/.test(note) && /Check it.s yours/.test(note), note.slice(0, 160));
    const checklist = (await p.locator("body").innerText()).replace(/\s+/g, " ");
    ok("checklist says Confirm your ABN, not Add your ABN", /Confirm your ABN We've filled it in/.test(checklist) && !/Add your ABN Needed before/.test(checklist));
    ok("intro says Confirm your ABN, then add", /is saved\. Confirm your ABN, then add a photo/.test(checklist) && !/Add your ABN, a photo/.test(checklist));
    await p.screenshot({ path: `${out}/finish-abn-researched.png` });
    await p.locator("#packages").scrollIntoViewIfNeeded();
    const pk = (await p.locator("#packages").innerText()).replace(/\s+/g, " ");
    ok("researched packages offered, no price, priced one absent", /Wedding day/.test(pk) && /Birthday party/.test(pk) && !/Mini shoot/.test(pk) && !/\$\s*250/.test(pk), pk.slice(0, 200));
    await p.screenshot({ path: `${out}/finish-packages-researched.png` });
  } catch (e) {
    ok("vendor journey completed", false, String(e.message).split("\n")[0]);
    await p.screenshot({ path: `${out}/error.png`, fullPage: true }).catch(() => {});
  }
}
await browser.close();
const passed = results.filter((x) => x.startsWith("PASS")).length;
const report = [...results, "", `${passed}/${results.length} passed`, `run ${run}, preview ${BASE}`].join("\n");
writeFileSync(`${out}/results.txt`, report);
console.log(report);
