// Local stand-in for Supabase's REST API, for screenshots of the isolated
// dev server only. Serves fixture listings (all is_demo = sample listings, no
// ratings or reviews) and empty results for everything else. Never talks to
// a real database.
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// MOCK_PORT lets two QA stacks run side by side.
const PORT = Number(process.env.MOCK_PORT ?? 54399);
const DIR = process.env.FIXTURE_DIR ?? path.dirname(new URL(import.meta.url).pathname);
const BASE = `http://127.0.0.1:${PORT}/fixtures`;
const now = new Date().toISOString();

const rows = [
  ["photographer", "Harbourlight Photography", "Mosman", "hourly", 180, null, "wedding.jpg", -33.829, 151.244],
  ["dj", "Northside Sound DJs", "Chatswood", "from", null, 900, "dj.jpg", -33.797, 151.181],
  ["decorator", "Bloom & Arch Styling", "Parramatta", "from", null, 1200, "arch.jpg", -33.815, 151.003],
  ["cakes_desserts", "Sugarleaf Cakes", "Surry Hills", "from", null, 450, "cake.jpg", -33.886, 151.211],
  ["caterer", "Long Table Catering", "Marrickville", "from", null, 35, "grazing.jpg", -33.911, 151.155],
  ["makeup_artist", "Glow Studio Bridal", "Bondi", "from", null, 220, "makeup.jpg", -33.891, 151.274],
  ["videographer", "Golden Hour Films", "Manly", "from", null, 2400, "video.jpg", -33.797, 151.288],
  ["florist", "Fern & Peony Florals", "Newtown", "from", null, 180, "bouquet.jpg", -33.898, 151.179],
  ["celebrant", "Vows by the Harbour", "Balmain", "fixed", null, 650, null, -33.859, 151.179],
  ["mc", "Mic Check MCs", "Ryde", "hourly", 150, null, null, -33.815, 151.104],
];
// Three deliberate shapes for the card tests:
//  0  complete: photo, verified, founding, rating + reviews, hourly price, available
//  8  incomplete: no photo, no suburb, quote-only price, not available
//  10 missing fields: very long name, every optional field null
const OVERRIDES = {
  0: { verified: true, founding_vendor: true, rating: 4.9, review_count: 23, rating_sum: 112.7, available: true },
  8: { city: null, pricing_model: "quote", hourly_rate: null, base_price: null, available: false },
  10: {
    name: "The Extraordinarily Long-Named Celebration Styling & Event Design Collective of Greater Western Sydney",
    city: null, pricing_model: null, hourly_rate: null, base_price: null, rating: null, review_count: null, rating_sum: null,
    portfolio_urls: null, event_types: null, languages: null, available: null, latitude: null, longitude: null, description: null,
  },
};
rows.push(["decorator", "placeholder", null, null, null, null, null, null, null]);
const vendors = rows.map(([service_type, name, city, pricing_model, hourly_rate, base_price, photo, latitude, longitude], i) => ({
  id: `00000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, "0")}`,
  created_at: now, updated_at: now, created_by: null,
  name, bio: null, service_type, description: `${name} — sample listing for local UI testing.`,
  hourly_rate, pricing_model, base_price, rating: null, review_count: 0, rating_sum: 0,
  acceptance_rate: null, avg_response_hours: null, verified: false, founding_vendor: i % 3 === 1,
  latitude, longitude, city, postcode: null, avatar_url: null,
  portfolio_urls: photo ? [`${BASE}/${photo}`] : [], equipment_list: [], available: i % 2 === 0,
  experience_years: null, event_types: ["Wedding", "Birthday", "Corporate"], languages: ["English"],
  packages: [], pricing_options: [], status: "approved", service_radius_km: 50, unavailable_dates: [],
  weekly_unavailable_days: [], cancellation_policy: null, locations_serviced: [], abn: null, gst_registered: false,
  is_demo: true, min_booking_hours: null, free_travel_km: null, travel_fee_cents_per_km: null, travels_regional: false,
  availability_confirmed_at: null,
  ...(OVERRIDES[i] ?? {}),
}));

function filterVendors(params) {
  let out = vendors;
  for (const [key, value] of params) {
    if (key === "service_type" && value.startsWith("eq.")) out = out.filter((v) => v.service_type === value.slice(3));
    if (key === "id" && value.startsWith("eq.")) out = out.filter((v) => v.id === value.slice(3));
    if (key === "id" && value.startsWith("in.(")) {
      const ids = value.slice(4, -1).split(",").map((s) => s.replaceAll('"', ""));
      out = out.filter((v) => ids.includes(v.id));
    }
    if (key === "event_types" && value.startsWith("cs.")) {
      const want = value.slice(4, -1).replaceAll('"', "");
      out = out.filter((v) => (v.event_types ?? []).includes(want));
    }
    if (key === "hourly_rate" && value.startsWith("gte.")) out = out.filter((v) => v.hourly_rate != null && v.hourly_rate >= +value.slice(4));
    if (key === "hourly_rate" && value.startsWith("lte.")) out = out.filter((v) => v.hourly_rate != null && v.hourly_rate <= +value.slice(4));
    if (key === "or") {
      const m = value.match(/ilike\."?%([^%]*)%/);
      if (m) {
        const term = m[1].toLowerCase();
        out = out.filter((v) => [v.name, v.city, v.description].some((f) => f?.toLowerCase().includes(term)));
      }
    }
  }
  const limit = params.get("limit");
  return limit ? out.slice(0, +limit) : out;
}

// ── Signed-in QA: an in-memory stand-in for the tables and RPCs customer
// pages use. One test customer; tokens are HS256 so the app confirms them
// with /auth/v1/user (below) instead of verifying a signature.
const TEST_USER = {
  id: "11111111-1111-4111-8111-111111111111",
  aud: "authenticated",
  role: "authenticated",
  email: "qa-customer@example.test",
  user_metadata: { full_name: "Test Customer" },
  app_metadata: { provider: "email" },
  created_at: now,
  email_confirmed_at: now,
};
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const WEDDING_ID = "22222222-2222-4222-8222-222222222223";
const CORPORATE_ID = "22222222-2222-4222-8222-222222222224";
const PARTY_ID = "22222222-2222-4222-8222-222222222225";
const EVENT_DEFAULTS = { organiser_user_id: TEST_USER.id, organiser_email: TEST_USER.email, status: "planning", created_at: now, notes: null, start_time: null, end_time: null, latitude: -33.87, longitude: 151.2, category_budgets: {}, planner_dismissed: [] };
const BOOKING_DEFAULTS = { client_user_id: TEST_USER.id, created_at: now, updated_at: now, start_time: null, end_time: null, event_time: null, duration_hours: null, notes: null };
const QUOTE_DEFAULTS = { client_user_id: TEST_USER.id, created_at: now, expires_at: new Date(Date.now() + 5 * 864e5).toISOString(), event_date: inDays(200), event_type: "Wedding", location: "Mosman", estimated_guests: "120", budget_range: null, vendor_note: null, booking_id: null, match_score: null };
const store = {
  users: [{ id: TEST_USER.id, email: TEST_USER.email, full_name: "Test Customer", role: "customer", saved_providers: [], created_at: "2026-09-01T00:00:00.000Z", terms_accepted_at: now, privacy_accepted_at: now, terms_version: "2026-10-25", onboarding_completed_at: now }],
  events: [
    { ...EVENT_DEFAULTS, id: EVENT_ID, name: "Mia's 30th", event_type: "Birthday", event_date: inDays(40), suburb: "Bondi", guest_count: "60", budget_total: 6000, required_services: ["photographer", "dj", "florist"] },
    // Planner scenarios (synthetic): a wedding mid-planning, a corporate
    // event with every vendor confirmed, a party with nothing booked yet.
    { ...EVENT_DEFAULTS, id: WEDDING_ID, name: "Sam & Priya's wedding", event_type: "Wedding", event_date: inDays(200), suburb: "Mosman", guest_count: "120", budget_total: 42000, required_services: ["photographer", "dj", "florist", "celebrant"], start_time: "15:00:00", end_time: "23:00:00", planner_dismissed: [] },
    { ...EVENT_DEFAULTS, id: CORPORATE_ID, name: "Harbour team offsite", event_type: "Corporate", event_date: inDays(30), suburb: "Barangaroo", guest_count: "80", budget_total: 15000, required_services: ["caterer", "photographer", "mc"], start_time: "09:00:00", end_time: "17:00:00" },
    { ...EVENT_DEFAULTS, id: PARTY_ID, name: null, event_type: "Party", event_date: inDays(15), suburb: "Newtown", guest_count: "40", budget_total: 2000, required_services: [] },
  ],
  bookings: [
    { ...BOOKING_DEFAULTS, id: "33333333-3333-4333-8333-333333333333", event_id: EVENT_ID, provider_id: vendors[0].id, provider_name: vendors[0].name, service_type: "photographer", status: "confirmed", event_date: inDays(40), total_price: 1440 },
    { ...BOOKING_DEFAULTS, id: "33333333-3333-4333-8333-333333333334", event_id: WEDDING_ID, provider_id: vendors[0].id, provider_name: vendors[0].name, service_type: "photographer", status: "confirmed", event_date: inDays(200), total_price: 4200, start_time: "14:00:00", end_time: "22:00:00" },
    { ...BOOKING_DEFAULTS, id: "33333333-3333-4333-8333-333333333335", event_id: CORPORATE_ID, provider_id: vendors[4].id, provider_name: vendors[4].name, service_type: "caterer", status: "confirmed", event_date: inDays(30), total_price: 3800, start_time: "11:30:00" },
    { ...BOOKING_DEFAULTS, id: "33333333-3333-4333-8333-333333333336", event_id: CORPORATE_ID, provider_id: vendors[0].id, provider_name: vendors[0].name, service_type: "photographer", status: "confirmed", event_date: inDays(30), total_price: 1200, start_time: "09:00:00" },
    { ...BOOKING_DEFAULTS, id: "33333333-3333-4333-8333-333333333337", event_id: CORPORATE_ID, provider_id: vendors[9].id, provider_name: vendors[9].name, service_type: "mc", status: "confirmed", event_date: inDays(30), total_price: 900 },
  ],
  job_cards: [{ id: "jc-1", booking_id: "33333333-3333-4333-8333-333333333334", arrival_time: "13:30:00", status: "confirmed", event_date: inDays(200), service_type: "photographer", vendor_email: "x@example.test", created_at: now, updated_at: now }],
  event_tasks: [
    { id: "task-1", event_id: WEDDING_ID, owner_user_id: TEST_USER.id, owner_email: TEST_USER.email, title: "Guests arrive", kind: "schedule", due_date: inDays(200), due_time: "14:30:00", details: null, done: false, dismissed: false, position: 1, template_key: null, created_at: now },
    { id: "task-2", event_id: WEDDING_ID, owner_user_id: TEST_USER.id, owner_email: TEST_USER.email, title: "Speeches", kind: "schedule", due_date: inDays(200), due_time: "19:30:00", details: "Best man, then parents", done: false, dismissed: false, position: 2, template_key: null, created_at: now },
    { id: "task-3", event_id: WEDDING_ID, owner_user_id: TEST_USER.id, owner_email: TEST_USER.email, title: "Pay the photographer's deposit", kind: "reminder", due_date: inDays(21), due_time: null, details: null, done: false, dismissed: false, position: 3, template_key: null, created_at: now },
    { id: "task-4", event_id: WEDDING_ID, owner_user_id: TEST_USER.id, owner_email: TEST_USER.email, title: "Song ideas for the entrance", kind: "note", due_date: null, due_time: null, details: "Something acoustic, not too slow", done: false, dismissed: false, position: 4, template_key: null, created_at: now },
    { id: "task-5", event_id: WEDDING_ID, owner_user_id: TEST_USER.id, owner_email: TEST_USER.email, title: "Confirm your venue", kind: "task", due_date: null, due_time: null, details: null, done: true, dismissed: false, position: 5, template_key: "confirm_venue", created_at: now },
  ],
  quote_requests: [
    { ...QUOTE_DEFAULTS, id: "q-1", event_id: WEDDING_ID, vendor_id: vendors[1].id, vendor_name: vendors[1].name, service_type: "dj", status: "pending", quoted_amount: null },
    { ...QUOTE_DEFAULTS, id: "q-2", event_id: WEDDING_ID, vendor_id: vendors[7].id, vendor_name: vendors[7].name, service_type: "florist", status: "quoted", quoted_amount: 1850 },
  ],
  page_views: [],
  event_vendors: [],
  messages: [],
  reviews: [],
  event_budget_items: [],
};
// Production fills owner ids from emails (sync_user_ids trigger) and gives
// new events their column defaults.
const OWNER_DEFAULTS = {
  events: { organiser_user_id: TEST_USER.id, planner_dismissed: [], category_budgets: {}, latitude: null, longitude: null },
  event_tasks: { owner_user_id: TEST_USER.id, dismissed: false, position: 0, kind: "task" },
  // What the vendor_quote_links_guard trigger sets on insert (expiry simplified to 30 days).
  vendor_quote_links: { status: "active", view_count: 0, first_viewed_at: null, claimed_at: null, claimed_by: null, quote_request_id: null, expires_at: new Date(Date.now() + 30 * 864e5).toISOString() },
};
const RPC = {
  my_unread_message_count: () => 2,
  my_conversations: () => [],
  my_quote_requests: () => store.quote_requests,
  booked_vendor_ids_on: () => [],
  my_service_providers: () => [],
  my_notification_preferences: () => [],
};

function b64url(s) { return Buffer.from(s).toString("base64url"); }
// Every account the mock knows: the fixture customer plus any made by an
// emailed code (passwordless sign-in QA). Codes are random per request and
// only readable through /__qa/otp, standing in for the person's inbox.
const AUTH_USERS = new Map([[TEST_USER.id, TEST_USER]]);
const OTP = new Map(); // email -> code
const LINKS = new Map(); // email -> { token_hash, redirect_to }
const OAUTH_CODES = new Map(); // code -> user id
const OAUTH_AS = { email: null, appOrigin: null };
export function testToken(user = TEST_USER) {
  return [b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })), b64url(JSON.stringify({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", aal: "aal1", amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }], exp: Math.floor(Date.now() / 1000) + 86400, user_metadata: user.user_metadata, session_id: "qa" })), "qa-signature"].join(".");
}
function bearerUser(req) {
  const t = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  try {
    const p = JSON.parse(Buffer.from(t.split(".")[1] ?? "", "base64url").toString());
    return t.endsWith(".qa-signature") ? (AUTH_USERS.get(p.sub) ?? null) : null;
  } catch { return null; }
}
function sessionFor(user) {
  return { access_token: testToken(user), refresh_token: `qa-refresh-${user.id}`, token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, user };
}
function userByEmail(email) {
  return [...AUTH_USERS.values()].find((u) => u.email.toLowerCase() === String(email ?? "").toLowerCase());
}

// PostgREST-style filters: eq, neq, in, is, not.is, gte, lte, gt, lt, cs.
function matches(row, key, raw) {
  const neg = raw.startsWith("not.");
  const v = neg ? raw.slice(4) : raw;
  const dot = v.indexOf(".");
  const op = v.slice(0, dot), arg = v.slice(dot + 1);
  const cell = row[key];
  let ok;
  if (op === "eq") ok = String(cell) === arg;
  else if (op === "neq") ok = String(cell) !== arg;
  else if (op === "in") ok = arg.slice(1, -1).split(",").map((x) => x.replaceAll('"', "")).includes(String(cell));
  else if (op === "is") ok = arg === "null" ? cell == null : String(cell) === arg;
  else if (op === "gte") ok = cell != null && cell >= arg;
  else if (op === "lte") ok = cell != null && cell <= arg;
  else if (op === "gt") ok = cell != null && cell > arg;
  else if (op === "lt") ok = cell != null && cell < arg;
  else if (op === "ilike" || op === "like") {
    // PostgREST LIKE: % any, _ one, backslash escapes the next character.
    let re = "";
    const src = decodeURIComponent(arg);
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === "\\" && i + 1 < src.length) re += src[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      else if (ch === "%") re += ".*";
      else if (ch === "_") re += ".";
      else re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    ok = cell != null && new RegExp(`^${re}$`, op === "ilike" ? "i" : "").test(String(cell));
  }
  else if (op === "cs") { const want = arg.replace(/^[{[]|[}\]]$/g, "").split(",").map((x) => x.replaceAll('"', "")); ok = Array.isArray(cell) && want.every((w) => cell.includes(w)); }
  else ok = true;
  return neg ? !ok : ok;
}
const RESERVED = new Set(["select", "order", "limit", "offset", "or", "on_conflict", "columns"]);
function query(rows, params) {
  let out = rows.filter((r) => [...params].every(([k, v]) => RESERVED.has(k) || matches(r, k, v)));
  const order = params.get("order");
  if (order) {
    const [col, dir] = order.split(",")[0].split(".");
    out = [...out].sort((x, y) => (x[col] > y[col] ? 1 : x[col] < y[col] ? -1 : 0) * (dir === "desc" ? -1 : 1));
  }
  const limit = params.get("limit");
  return limit ? out.slice(0, +limit) : out;
}
function readBody(req) {
  return new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { r(d ? JSON.parse(d) : null); } catch { r(null); } }); });
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*", ...headers });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return send(204);
    if (url.pathname.startsWith("/fixtures/")) {
      const file = path.join(DIR, "photos", path.basename(url.pathname));
      if (!existsSync(file)) return send(404, { error: "not found" });
      res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "max-age=3600" });
      return res.end(readFileSync(file));
    }
    if (url.pathname === "/auth/v1/user") {
      const u = bearerUser(req);
      if (!u) return send(401, { message: "invalid token" });
      if (req.method === "PUT") { const body = await readBody(req); Object.assign(u.user_metadata, body?.data ?? {}); }
      return send(200, u);
    }
    if (url.pathname === "/auth/v1/otp" && req.method === "POST") {
      const body = await readBody(req);
      const email = String(body?.email ?? "").trim();
      if (!email) return send(400, { error_code: "validation_failed", msg: "email required" });
      if (!userByEmail(email)) {
        if (body?.create_user === false) return send(422, { error_code: "otp_disabled", msg: "Signups not allowed for otp" });
        const id = crypto.randomUUID();
        AUTH_USERS.set(id, { id, aud: "authenticated", role: "authenticated", email, user_metadata: { ...(body?.data ?? {}) }, app_metadata: { provider: "email" }, created_at: new Date().toISOString(), email_confirmed_at: null });
        store.users.push({ id, email, role: body?.data?.role === "vendor" ? "vendor" : "customer", saved_providers: [], created_at: new Date().toISOString() });
      }
      OTP.set(email.toLowerCase(), String(Math.floor(100000 + Math.random() * 900000)));
      // The email's button: a token hash for /auth/confirm, and where it returns to.
      LINKS.set(email.toLowerCase(), { token_hash: crypto.randomBytes(16).toString("hex"), redirect_to: url.searchParams.get("redirect_to") });
      return send(200, {});
    }
    if (url.pathname === "/auth/v1/verify" && req.method === "POST") {
      const body = await readBody(req);
      let email = String(body?.email ?? "").toLowerCase();
      if (body?.token_hash) {
        // The email's button, opened on any device: one use, shares the code's lifetime.
        email = [...LINKS.entries()].find(([, l]) => l.token_hash === body.token_hash)?.[0] ?? "";
        if (!email) return send(403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
      } else if (!OTP.has(email) || OTP.get(email) !== String(body?.token)) {
        return send(403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
      }
      const user = userByEmail(email);
      if (!user) return send(403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
      OTP.delete(email);
      LINKS.delete(email);
      user.email_confirmed_at ??= new Date().toISOString();
      user.last_sign_in_at = new Date().toISOString();
      return send(200, sessionFor(user));
    }
    // Stands in for Sai pasting the prepared message into the business's own thread.
    if (url.pathname === "/__qa/ownership-code") {
      const d = (store.vendor_listing_drafts ?? []).find((x) => x.id === url.searchParams.get("draft") || x.data?.businessName === url.searchParams.get("name"));
      return send(200, { code: d?.ownership_code ?? null });
    }
    if (url.pathname === "/__qa/otp") {
      const e = String(url.searchParams.get("email") ?? "").toLowerCase();
      return send(200, { code: OTP.get(e) ?? null, ...(LINKS.get(e) ?? {}) });
    }
    // Mocked Google: /authorize signs in as the address set by /__qa/oauth-as
    // and returns to our callback with a one-time code (PKCE exchange below).
    if (url.pathname === "/__qa/oauth-as") { OAUTH_AS.email = url.searchParams.get("email"); return send(200, {}); }
    // Where the QA app runs (the app names https://evntlyapp.com in OAuth
    // redirects, as in production). Set by the test, or QA_APP_ORIGIN at start.
    if (url.pathname === "/__qa/app-origin") {
      const o = url.searchParams.get("url");
      if (o && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o)) OAUTH_AS.appOrigin = o;
      return send(200, { appOrigin: OAUTH_AS.appOrigin ?? process.env.QA_APP_ORIGIN ?? null });
    }
    if (url.pathname === "/auth/v1/authorize") {
      const email = OAUTH_AS.email ?? "qa-google@example.test";
      let user = userByEmail(email);
      if (!user) {
        const id = crypto.randomUUID();
        user = { id, aud: "authenticated", role: "authenticated", email, user_metadata: { full_name: "QA Google" }, app_metadata: { provider: "google" }, created_at: new Date().toISOString(), email_confirmed_at: new Date().toISOString() };
        AUTH_USERS.set(id, user);
        store.users.push({ id, email, role: "customer", saved_providers: [], created_at: new Date().toISOString() });
      }
      const code = crypto.randomBytes(12).toString("hex");
      OAUTH_CODES.set(code, user.id);
      // The app always names evntlyapp.com (SITE_URL); locally, send it to the QA app instead.
      const back = new URL(url.searchParams.get("redirect_to"));
      const appOrigin = OAUTH_AS.appOrigin ?? process.env.QA_APP_ORIGIN;
      if (appOrigin && back.origin === "https://evntlyapp.com") {
        const local = new URL(appOrigin);
        back.protocol = local.protocol; back.host = local.host;
      }
      back.searchParams.set("code", code);
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
      const body = await readBody(req);
      const id = OAUTH_CODES.get(body?.auth_code);
      if (!id) return send(400, { error_code: "flow_state_not_found", msg: "invalid flow state" });
      OAUTH_CODES.delete(body.auth_code);
      return send(200, sessionFor(AUTH_USERS.get(id)));
    }
    if (url.pathname === "/auth/v1/logout") return send(204);
    if (url.pathname === "/auth/v1/.well-known/jwks.json") return send(200, { keys: [] });
    if (url.pathname.startsWith("/auth/")) return send(401, { message: "isolated: no auth" });
    if (url.pathname === "/__qa/token") {
      // ?email= signs in as another account the mock knows (quote link QA).
      const u = url.searchParams.get("email") ? userByEmail(url.searchParams.get("email")) : TEST_USER;
      return u ? send(200, { access_token: testToken(u), user: u }) : send(404, { error: "unknown user" });
    }
    // Quote link QA: a vendor account with a live (approved, non-sample)
    // listing in the quote link pilot. Synthetic values only.
    if (url.pathname === "/__qa/quote-link-vendor") {
      const email = url.searchParams.get("email") ?? `qa-ql-vendor-${Date.now().toString(36)}@example.test`;
      let user = userByEmail(email);
      if (!user) {
        const id = crypto.randomUUID();
        user = { id, aud: "authenticated", role: "authenticated", email, user_metadata: { full_name: "QA Quote Vendor", role: "vendor" }, app_metadata: { provider: "email" }, created_at: new Date().toISOString(), email_confirmed_at: new Date().toISOString() };
        AUTH_USERS.set(id, user);
        store.users.push({ id, email, role: "vendor", saved_providers: [], created_at: new Date().toISOString(), onboarding_completed_at: new Date().toISOString() });
      }
      const listing = { ...vendors[1], id: crypto.randomUUID(), name: "Harbour Beats (QA)", owner_user_id: user.id, status: "approved", is_demo: false, created_at: new Date().toISOString() };
      (store.own_listings ??= []).push(listing);
      (store.vendor_quote_link_pilot ??= []).push({ vendor_id: listing.id, added_at: new Date().toISOString() });
      return send(200, { email, vendorId: listing.id, userId: user.id });
    }
    if (url.pathname === "/__qa/quote-links") return send(200, { links: store.vendor_quote_links ?? [], quotes: store.quote_requests.filter((q) => q.origin === "vendor_link") });
    if (url.pathname === "/__qa/state") return send(200, { saved: store.users[0].saved_providers, page_views: store.page_views.length, event_tasks: store.event_tasks, planner_events: store.planner_events ?? [], events: store.events.map((e) => ({ id: e.id, planner_dismissed: e.planner_dismissed })) });
    if (url.pathname === "/rest/v1/service_providers" && (req.method === "POST" || req.method === "PATCH")) {
      const u = bearerUser(req);
      const own = (store.own_listings ??= []);
      const body = await readBody(req);
      if (req.method === "POST" && u) {
        const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), owner_user_id: u.id, ...(Array.isArray(body) ? body[0] : body), status: "draft" };
        own.push(row);
        // The claim link trigger (20261201100000): the claimed draft points at the new listing.
        const d = (store.vendor_listing_drafts ?? []).find((x) => x.claimed_by === u.id && !x.provider_id);
        if (d) d.provider_id = row.id;
        return send(201);
      }
      const hit = query(own.filter((l) => u && l.owner_user_id === u.id), url.searchParams);
      hit.forEach((r) => Object.assign(r, body));
      return send(204);
    }
    if (url.pathname === "/rest/v1/service_providers") {
      // Live QA listings (quote links) are found by id like the fixtures.
      const ownLive = query((store.own_listings ?? []).filter((l) => l.status === "approved"), url.searchParams);
      const data = url.searchParams.get("id")?.startsWith("eq.") && ownLive.length ? ownLive : filterVendors(url.searchParams);
      const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
      if (single) return data[0] ? send(200, data[0]) : send(406, { code: "PGRST116", message: "no rows" });
      return send(200, data, { "content-range": `0-${Math.max(data.length - 1, 0)}/${data.length}` });
    }
    // Vendor photo uploads (vendor journey QA): the file goes straight to
    // storage, the server action lists it back to check type and size, then
    // saves a portfolio row. Only what those calls need.
    const MIME_BY_EXT = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", mp4: "video/mp4", mov: "video/quicktime" };
    const upload = url.pathname.match(/^\/storage\/v1\/object\/(?!list\/|public\/|sign\/)([^/]+)\/(.+)$/);
    if (upload && (req.method === "POST" || req.method === "PUT")) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const path = decodeURIComponent(upload[2]);
      const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
      (store.objects ??= []).push({ bucket: upload[1], path, size: Buffer.concat(chunks).length, type: MIME_BY_EXT[ext] ?? "application/octet-stream" });
      return send(200, { Key: `${upload[1]}/${path}`, Id: crypto.randomUUID() });
    }
    const listing = url.pathname.match(/^\/storage\/v1\/object\/list\/([^/]+)$/);
    if (listing && req.method === "POST") {
      const q = (await readBody(req)) ?? {};
      const prefix = String(q.prefix ?? "").replace(/\/$/, "");
      const hits = (store.objects ?? []).filter((o) => o.bucket === listing[1] && o.path.slice(0, o.path.lastIndexOf("/")) === prefix && (!q.search || o.path.slice(o.path.lastIndexOf("/") + 1).includes(q.search)));
      return send(200, hits.map((o) => ({ name: o.path.slice(o.path.lastIndexOf("/") + 1), id: o.path, metadata: { size: o.size, mimetype: o.type } })));
    }
    if (url.pathname === "/rest/v1/portfolio_items" && req.method === "POST") {
      const body = await readBody(req);
      for (const r of Array.isArray(body) ? body : [body]) (store.portfolio_items ??= []).push({ id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), thumbnail_url: null, event_type_tag: null, sort_order: 0, ...r });
      return send(201);
    }
    if (url.pathname === "/rest/v1/portfolio_items") {
      // Vendor 01 gets a portfolio (bright and dark photos) for lightbox tests.
      const pid = (url.searchParams.get("provider_id") ?? "").replace(/^eq\./, "");
      const photos = pid.endsWith("01") ? ["wedding.jpg", "bouquet.jpg", "cake.jpg", "arch.jpg"] : [];
      const fixtures = photos.map((f, i) => ({ id: `p${i}`, created_at: now, updated_at: now, provider_id: pid, media_type: "image", media_url: `${BASE}/${f}`, thumbnail_url: null, caption: null, event_type_tag: null, sort_order: i }));
      return send(200, [...fixtures, ...(store.portfolio_items ?? []).filter((r) => r.provider_id === pid)]);
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const name = url.pathname.slice("/rest/v1/rpc/".length);
      // Vendor claim QA: each account's own listings, and the claim RPCs from
      // migration 20261201100000 (same statuses, no concurrency).
      // Submit for review (20261206090000): the database decides completeness;
      // here a draft with a photo and a package (or quote) goes to review.
      if (name === "submit_listing_for_review") {
        const a = (await readBody(req)) ?? {};
        const u = bearerUser(req);
        const l = (store.own_listings ?? []).find((x) => x.id === a.p_provider_id && u && x.owner_user_id === u.id);
        if (!l) return send(400, { code: "P0001", message: "Listing not found." });
        const photos = (store.portfolio_items ?? []).filter((r) => r.provider_id === l.id).length;
        if (!photos) return send(400, { code: "P0001", message: "Add a photo first." });
        l.status = "pending";
        return send(200, "pending_review");
      }
      if (name === "my_service_providers") {
        const u = bearerUser(req);
        const own = (store.own_listings ??= []).filter((l) => u && l.owner_user_id === u.id);
        return send(200, query(own, url.searchParams));
      }
      if (name === "reserve_listing_draft") {
        const a = (await readBody(req)) ?? {};
        const d = (store.vendor_listing_drafts ?? []).find((x) => x.id === a.p_draft_id);
        if (!d) return send(200, [{ status: "not_found" }]);
        if (d.claimed_by && d.claimed_by !== a.p_user_id) return send(200, [{ status: "taken" }]);
        if (d.claimed_by === a.p_user_id) return send(200, [{ status: d.provider_id ? "saved" : "resumed", ownership_method: d.ownership_method, ownership_code: d.ownership_code, provider_id: d.provider_id ?? null }]);
        const sameEmail = d.email && d.email.toLowerCase() === String(a.p_user_email).toLowerCase();
        const method = d.origin !== "assisted" ? null : !d.email ? "channel_code" : sameEmail ? (d.email_source === "published" ? "email_review" : "email_match") : null;
        if (d.origin === "assisted" && !method) return send(200, [{ status: "forbidden" }]);
        Object.assign(d, { claimed_by: a.p_user_id, claimed_at: new Date().toISOString(), ownership_method: method, ownership_code: method === "channel_code" ? a.p_code : null, ownership_verified_at: method === "email_match" ? new Date().toISOString() : null });
        return send(200, [{ status: "claimed", ownership_method: method, ownership_code: d.ownership_code, provider_id: null }]);
      }
      if (name === "release_listing_draft") return send(200, null);
      // Quote links (migration 20261209090000), same results as the SQL.
      if (name === "record_vendor_quote_link_view") {
        const a = (await readBody(req)) ?? {};
        const l = (store.vendor_quote_links ?? []).find((x) => x.token_hash === a.p_token_hash);
        if (l) { l.view_count = (l.view_count ?? 0) + 1; l.first_viewed_at ??= new Date().toISOString(); }
        return send(200, null);
      }
      if (name === "claim_vendor_quote_link") {
        const a = (await readBody(req)) ?? {};
        const reply = (result, quote_request_id = null) => send(200, [{ result, quote_request_id }]);
        const l = (store.vendor_quote_links ?? []).find((x) => x.token_hash === a.p_token_hash);
        if (!l) return reply("not_found");
        if (l.status === "claimed") return l.claimed_by === a.p_customer ? reply("already_yours", l.quote_request_id) : reply("taken");
        if (l.status === "withdrawn") return reply("withdrawn");
        if (l.status === "expired" || new Date(l.expires_at) <= new Date()) return reply("expired");
        if (a.p_customer === l.vendor_user_id) return reply("own_listing");
        const customer = AUTH_USERS.get(a.p_customer);
        if (!customer?.email_confirmed_at) return reply("unverified");
        const listing = (store.own_listings ?? []).find((x) => x.id === l.vendor_id);
        const q = {
          ...QUOTE_DEFAULTS, id: `ql-${store.quote_requests.length + 1}`, client_user_id: customer.id, vendor_user_id: l.vendor_user_id, vendor_id: l.vendor_id,
          vendor_name: listing?.name ?? "Vendor", service_type: listing?.service_type ?? null, event_id: null, event_date: l.event_date, event_type: l.event_type,
          location: l.suburb, estimated_guests: String(l.estimated_guests), status: "quoted", quoted_amount: l.quoted_amount, origin: "vendor_link", share_source: "quote_link",
          created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
        };
        store.quote_requests.push(q);
        Object.assign(l, { status: "claimed", claimed_at: new Date().toISOString(), claimed_by: customer.id, quote_request_id: q.id });
        return reply("claimed", q.id);
      }
      if (name === "accept_quote") {
        const a = (await readBody(req)) ?? {};
        const u = bearerUser(req);
        const q = store.quote_requests.find((x) => x.id === a.p_quote_id && u && x.client_user_id === u.id);
        if (!q) return send(400, { code: "P0001", message: "Quote request not found." });
        if (q.status !== "quoted") return send(400, { code: "P0001", message: "This quote isn't ready to accept yet." });
        const booking = { ...BOOKING_DEFAULTS, id: crypto.randomUUID(), client_user_id: u.id, provider_id: q.vendor_id, provider_name: q.vendor_name, service_type: q.service_type, status: "pending", event_date: q.event_date, total_price: q.quoted_amount, event_id: null };
        store.bookings.push(booking);
        Object.assign(q, { status: "accepted", booking_id: booking.id });
        return send(200, booking.id);
      }
      if (name === "verify_ownership_code") {
        const a = (await readBody(req)) ?? {};
        const d = (store.vendor_listing_drafts ?? []).find((x) => x.claimed_by === a.p_user_id && x.ownership_method === "channel_code" && !x.ownership_verified_at);
        if (!d) return send(200, "none");
        d.code_tries = (d.code_tries ?? 0) + 1;
        if (d.code_tries > 5) return send(200, "locked");
        if (d.ownership_code !== a.p_code) return send(200, "mismatch");
        d.ownership_verified_at = new Date().toISOString();
        return send(200, "verified");
      }
      const fn = RPC[name];
      const data = fn ? fn() : [];
      return send(200, Array.isArray(data) ? query(data, url.searchParams) : data);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const rows = (store[table] ??= []);
      const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
      const wantRows = (req.headers.prefer ?? "").includes("return=representation");
      if (req.method === "POST") {
        const body = await readBody(req);
        const added = (Array.isArray(body) ? body : [body]).filter(Boolean).map((r) => ({ id: r.id ?? (table === "vendor_quote_links" ? crypto.randomUUID() : table === "events" ? `22222222-2222-4222-8222-${String(900000000000 + rows.length).padStart(12, "0")}` : `${table}-${rows.length + 1}`), created_at: new Date().toISOString(), ...OWNER_DEFAULTS[table], ...r }));
        rows.push(...added);
        return wantRows ? send(201, single ? added[0] : added) : send(201);
      }
      if (req.method === "PATCH") {
        const body = await readBody(req);
        const hit = query(rows, url.searchParams);
        hit.forEach((r) => Object.assign(r, body));
        return wantRows ? send(200, single ? hit[0] ?? null : hit) : send(204);
      }
      if (req.method === "DELETE") {
        const hit = new Set(query(rows, url.searchParams));
        store[table] = rows.filter((r) => !hit.has(r));
        return send(204);
      }
      const data = query(rows, url.searchParams);
      if (single) return data[0] ? send(200, data[0]) : send(406, { code: "PGRST116", message: "no rows" });
      return send(200, data, { "content-range": `0-${Math.max(data.length - 1, 0)}/${data.length}` });
    }
    send(404, { error: "isolated mock" });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`mock supabase on ${PORT}`));
