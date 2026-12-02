// Release security probe on the REAL local stack (PostgREST + Postgres with
// production's grants replayed by apply-prod-grants.sh). Synthetic users only.
//   node tests/e2e/real-supabase/release-access-probe.mjs
// Signs local test JWTs with the LOCAL stack's own secret (read from the local
// container, never printed). Never talks to production.
import { execSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";

const REST = "http://127.0.0.1:54321/rest/v1";
const sql = (q) =>
  execSync(`docker exec -i supabase_db_evntly-qa psql -U postgres -d postgres -qAt -F '|' -v ON_ERROR_STOP=1`, { input: q, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const secret = execSync(`docker inspect supabase_auth_evntly-qa --format '{{range .Config.Env}}{{println .}}{{end}}'`)
  .toString()
  .split("\n")
  .find((l) => l.startsWith("GOTRUE_JWT_SECRET="))
  .slice("GOTRUE_JWT_SECRET=".length);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims) {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ iss: "supabase-demo", exp: Math.floor(Date.now() / 1000) + 3600, ...claims });
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
}
const ANON = jwt({ role: "anon" });
const results = [];
const ok = (n, p, d = "") => results.push(`${p ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`);

// PostgREST must see this release's functions, or "not found" could pass as "denied".
sql(`notify pgrst, 'reload schema'`);
await new Promise((r) => setTimeout(r, 1500));

// Synthetic users and listings.
const run = randomUUID().slice(0, 6);
const A = randomUUID(), B = randomUUID(), ADM = randomUUID();
sql(`insert into auth.users (id, email, email_confirmed_at, aud, role) values
  ('${A}', 'probe-a-${run}@example.test', now(), 'authenticated', 'authenticated'),
  ('${B}', 'probe-b-${run}@example.test', now(), 'authenticated', 'authenticated'),
  ('${ADM}', 'probe-admin-${run}@example.test', now(), 'authenticated', 'authenticated')
  on conflict do nothing;
  set session_replication_role = replica; update public.users set role = 'admin' where id = '${ADM}'; set session_replication_role = origin;`);
const tok = (id, email, aal = "aal1") => jwt({ sub: id, role: "authenticated", email, aal });
const TA = tok(A, `probe-a-${run}@example.test`);
const TB = tok(B, `probe-b-${run}@example.test`);
const TADM1 = tok(ADM, `probe-admin-${run}@example.test`, "aal1"); // admin WITHOUT MFA
const spA = sql(`insert into public.service_providers (owner_user_id, owner_email, name, service_type, status, pricing_model, city, is_demo)
  values ('${A}', 'probe-a-${run}@example.test', 'Probe A ${run}', 'florist', 'draft', 'quote', 'Parramatta', true) returning id`);

// Guard: a garbled id would make every cross-vendor check pass for the wrong reason.
if (!/^[0-9a-f-]{36}$/.test(spA)) throw new Error(`bad synthetic listing id: ${JSON.stringify(spA)}`);

async function call(token, method, path, body) {
  const r = await fetch(`${REST}${path}`, {
    method,
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await r.json();
  } catch {
    /* empty */
  }
  return { status: r.status, data };
}
// A 404 ("function/relation not found") is NOT a denial: it would hide a missing object.
const denied = (r) => r.status === 401 || r.status === 403 || (r.status === 400 && /permission denied|42501/i.test(JSON.stringify(r.data)));
const empty = (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 0;

// 1. Private tables: nobody but the service role.
for (const t of ["vendor_listing_drafts", "vendor_listing_draft_events", "service_provider_quote_ranges", "shared_email_domains", "vendor_research_previews", "vendor_discovery_runs", "vendor_discovery_events"]) {
  for (const [who, token] of [["anon", ANON], ["vendor", TA], ["admin without MFA", TADM1]]) {
    const r = await call(token, "GET", `/${t}?select=*&limit=1`);
    ok(`${who} can't read ${t}`, denied(r) || empty(r), `${r.status}`);
  }
}
// 2. Service-role-only functions.
for (const [fn, args] of [
  ["reserve_listing_draft", { p_draft_id: randomUUID(), p_user_id: A, p_user_email: "x@y.z", p_token_hash: null, p_code: "K7M2PQ" }],
  ["prepare_assisted_draft", { p_token_hash: "0".repeat(64), p_data: { businessName: "Evil" }, p_email: null, p_email_source: null, p_prospect_id: null, p_created_by: A, p_permission_note: "pretend permission", p_permission_at: new Date().toISOString(), p_expires_at: new Date(Date.now() + 864e5).toISOString() }],
  ["verify_ownership_code", { p_user_id: A, p_code: "K7M2PQ" }],
  ["start_business_email_challenge", { p_user_id: A, p_code_hash: "0".repeat(64) }],
  ["verify_business_email_code", { p_user_id: A, p_code_hash: "0".repeat(64) }],
  ["verify_by_business_email_login", { p_user_id: A, p_login_email: "x@y.z" }],
  ["business_email_trust", { p_draft_id: randomUUID() }],
  ["release_stale_draft_claims", {}],
]) {
  for (const [who, token] of [["anon", ANON], ["vendor", TA]]) {
    const r = await call(token, "POST", `/rpc/${fn}`, args);
    ok(`${who} can't call ${fn}`, denied(r), `${r.status}`);
  }
}
// 3. Public listing data: public price fields yes, private contact fields no.
{
  const pub = await call(ANON, "GET", `/service_providers?id=eq.${spA}&select=name,price_display,price_from,public_range_min,quote_services`);
  ok("anon can read public listing and price fields", pub.status === 200, `${pub.status}`);
  for (const col of ["phone", "owner_email", "social_link"]) {
    const r = await call(ANON, "GET", `/service_providers?id=eq.${spA}&select=${col}`);
    ok(`anon can't read service_providers.${col}`, denied(r) || r.status === 401, `${r.status}`);
  }
}
// 4. Cross-vendor: B can't touch A's quote profile, price display, status or private range.
{
  const save = (token) =>
    call(token, "POST", "/rpc/save_quote_profile", {
      p_provider_id: spA, p_services: ["One", "Two", "Three"], p_needs: "Date and venue please", p_reply_hours: 24,
      p_range_min: 1000, p_range_max: 2000, p_display: "range", p_price_from: null, p_publish_range: true,
    });
  const bSave = await save(TB);
  ok("vendor B can't save vendor A's quote profile (refused by the owner check, not 'not found')", bSave.status >= 400 && /Not your listing/.test(JSON.stringify(bSave.data)), `${bSave.status} ${JSON.stringify(bSave.data)?.slice(0, 80)}`);
  const mine = await call(TB, "POST", "/rpc/my_quote_profile", { p_provider_id: spA });
  ok("vendor B can't read vendor A's private range", mine.status === 200 && mine.data.length === 0, JSON.stringify(mine.data));
  const upd = await call(TB, "PATCH", `/service_providers?id=eq.${spA}`, { price_display: "from", price_from: 1 });
  ok("vendor B can't change vendor A's listing", upd.status >= 400 || empty(upd), `${upd.status}`);
  const aSave = await save(TA);
  ok("vendor A can save their own (private range kept private)", aSave.status < 300, `${aSave.status} ${JSON.stringify(aSave.data)?.slice(0, 160)}`);
  const ownRange = await call(TA, "POST", "/rpc/my_quote_profile", { p_provider_id: spA });
  ok("vendor A reads their own range", ownRange.data?.[0]?.range_min === 1000);
  const appr = await call(TA, "PATCH", `/service_providers?id=eq.${spA}`, { status: "approved" });
  ok("a vendor can't approve their own listing", appr.status >= 400, `${appr.status}`);
  const sub = await call(TB, "POST", "/rpc/submit_listing_for_review", { p_provider_id: spA });
  ok("vendor B can't submit vendor A's listing (Listing not found)", sub.status >= 400 && /not found/i.test(JSON.stringify(sub.data)), `${sub.status}`);
}
// 5. Admin RPCs need MFA (aal2).
for (const fn of ["admin_vendor_journey_funnel", "admin_verified_vendor_funnel"]) {
  const r = await call(TADM1, "POST", `/rpc/${fn}`, fn === "admin_vendor_journey_funnel" ? { p_days: 30 } : {});
  ok(`admin without MFA gets nothing from ${fn}`, r.status >= 400 || (Array.isArray(r.data) && r.data.length === 0), `${r.status}`);
}

// Clean up the synthetic rows.
sql(`delete from public.service_provider_quote_ranges where provider_id='${spA}'; delete from public.service_providers where id='${spA}';
     delete from public.users where id in ('${A}','${B}','${ADM}'); delete from auth.users where id in ('${A}','${B}','${ADM}');`);
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} passed, ${results.filter((r) => r.startsWith("FAIL")).length} failed`);
