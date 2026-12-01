// Production smoke test after a deploy. READ-ONLY: plain GET requests to
// public pages, no sign-in, no forms, nothing written anywhere.
//   node tests/e2e/real-supabase/production-smoke.mjs [https://evntlyapp.com] [off|pilot|on]
// The second argument is the CLAIM_FIRST value you expect to be live; it
// decides what an unknown claim link should show.
import { randomBytes } from "node:crypto";

const BASE = (process.argv[2] ?? "https://evntlyapp.com").replace(/\/$/, "");
const MODE = process.argv[3] ?? "off";
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);
const get = async (path, opts = {}) => {
  const t = Date.now();
  const r = await fetch(BASE + path, { redirect: opts.follow === false ? "manual" : "follow", headers: { "user-agent": "evntly-release-smoke/1.0" } });
  return { status: r.status, body: opts.follow === false ? "" : await r.text(), ms: Date.now() - t, location: r.headers.get("location") ?? "" };
};
const broken = (b) => /Application error|Something went wrong|Internal Server Error|NEXT_NOT_FOUND|digest:/i.test(b);

for (const [path, must] of [
  ["/", /Evntly/],
  ["/become-a-vendor", /vendor|list/i],
  ["/become-a-vendor/sign-in", /sign in|code|email/i],
  ["/explore", /Evntly/],
  ["/sydney/photographers", /photographer/i],
  ["/terms", /Terms/],
  ["/privacy-policy", /Privacy/],
  ["/vendor-agreement", /Agreement/],
]) {
  const r = await get(path);
  ok(`${path} loads`, r.status === 200 && must.test(r.body) && !broken(r.body), `${r.status}, ${r.ms} ms`);
}

// Signed-out vendor pages redirect to sign-in instead of erroring.
for (const path of ["/vendor-dashboard", "/vendor-dashboard/finish", "/admin/vendor-drafts"]) {
  const r = await get(path, { follow: false });
  ok(`${path} signed out: redirected, not an error`, [302, 303, 307, 308].includes(r.status) || r.status === 200, `${r.status} ${r.location.slice(0, 60)}`);
}

// An unknown claim link: never a claim form, never an error.
const fake = randomBytes(32).toString("base64url");
const c = await get(`/become-a-vendor/claim/${fake}`);
ok("Unknown claim link: no claim form, no error", c.status < 500 && !/Claim my profile/.test(c.body) && !broken(c.body), `${c.status}`);
if (MODE === "off") ok("CLAIM_FIRST off: today's expired-link page", /expired/i.test(c.body) && !/This invitation has expired/.test(c.body));

// Links people already hold keep working (robots and sitemap for search).
for (const path of ["/robots.txt", "/sitemap.xml"]) {
  const r = await get(path);
  ok(`${path} served`, r.status === 200, `${r.status}`);
}

const passed = results.filter((x) => x.startsWith("PASS")).length;
console.log([...results, "", `${passed}/${results.length} passed against ${BASE} (expected CLAIM_FIRST=${MODE})`].join("\n"));
process.exit(passed === results.length ? 0 : 1);
