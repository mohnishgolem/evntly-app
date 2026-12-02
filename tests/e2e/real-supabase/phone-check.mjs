// Real-phone check helper for HOSTED STAGING only (evntly-staging).
//   node phone-check.mjs prepare   fresh synthetic claim links (old phone-check drafts revoked)
//   node phone-check.mjs status    one JSON snapshot of every check
//   node phone-check.mjs watch     every 10 s: auto-send the ownership code for synthetic
//                                  drafts, verify each step in the database, and after a
//                                  check is submitted, detach that listing so the next
//                                  claim works (the account stays: next sign-in is the
//                                  returning-vendor email). Prints one line per change.
//   node phone-check.mjs cleanup   delete ALL synthetic data on staging (journeys + phone)
// env: TARGET_DB_URL, STAGING_SERVICE_ROLE_KEY (from ~/.evntly-staging.env)
// Writes ~/.evntly-phone-check.json (600) and, with STATUS_OUT, a status JSON (no tokens).
import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { homedir } from "node:os";

const REF = "ksrsjavkfulhznjhexqj";
const API = `https://${REF}.supabase.co`;
// The staging preview under test, and (claim-first) the tester's own email as the owner's.
const SITE = process.env.PHONE_SITE ?? "https://evntly-r9d3fyhaz-mohnishgolems-projects.vercel.app";
const OWNER_EMAIL = process.env.PHONE_EMAIL ?? null;
const DB = process.env.TARGET_DB_URL;
const KEY = process.env.STAGING_SERVICE_ROLE_KEY;
if (!DB?.includes(`postgres.${REF}:`)) throw new Error("TARGET_DB_URL is not the staging database; refusing.");
const STATE = `${homedir()}/.evntly-phone-check.json`;
const STAFF_EMAIL = "release-admin@example.test";
const PREFIX = "Phone Check";

const sql = (q) =>
  execSync(`docker exec -i -e U supabase_db_evntly-qa sh -c 'psql "$U" -qAt -F "|" -v ON_ERROR_STOP=1'`, {
    input: q, env: { ...process.env, U: DB }, stdio: ["pipe", "pipe", "pipe"],
  }).toString().trim();
const esc = (s) => String(s).replace(/'/g, "''");

const CHECKS = [
  { key: "ig", label: "Instagram DM on iPhone (then Open in browser)", biz: "Phone Check Instagram Florals", cat: "florist" },
  { key: "fb", label: "Facebook Messenger", biz: "Phone Check Messenger Photo", cat: "photographer" },
  { key: "spare", label: "Spare link", biz: "Phone Check Spare Cakes", cat: "florist" },
];

function staff() {
  return sql(`select id from auth.users where email='${STAFF_EMAIL}'`) ||
    sql(`insert into auth.users (id, email, aud, role, email_confirmed_at, raw_user_meta_data, instance_id)
      values (gen_random_uuid(), '${STAFF_EMAIL}', 'authenticated', 'authenticated', now(), '{"full_name":"Release Admin"}', '00000000-0000-0000-0000-000000000000') returning id`);
}

function prepare() {
  const admin = staff();
  sql(`update public.vendor_listing_drafts set revoked_at = now() where data->>'businessName' like '${PREFIX}%' and revoked_at is null and claimed_at is null`);
  const drafts = CHECKS.map((c, i) => {
    const token = randomBytes(32).toString("base64url");
    const data = JSON.stringify({ serviceType: c.cat, businessName: c.biz, city: "Parramatta", eventTypes: ["Wedding", "Corporate"], pricingModel: "quote", instagram: `qa_phone_${c.key}_${Date.now() % 100000}`, bio: "", bioSource: "assisted" });
    const email = OWNER_EMAIL ? `'${esc(OWNER_EMAIL)}'` : "null";
    const source = OWNER_EMAIL ? "'owner_provided'" : "null";
    const id = sql(`select public.prepare_assisted_draft('${createHash("sha256").update(token).digest("hex")}', '${esc(data)}'::jsonb, ${email}, ${source}, null, '${admin}', 'QA phone check: synthetic business, tester is Sai', now(), now() + interval '14 days')`);
    sql(`update public.vendor_listing_drafts set campaign = 'claim-first-pilot' where id = '${id}'`);
    return { ...c, id, link: `${SITE}/become-a-vendor/claim/${token}` };
  });
  writeFileSync(STATE, JSON.stringify({ drafts, results: {} }, null, 2));
  chmodSync(STATE, 0o600);
  for (const d of drafts) console.log(`${d.key}\t${d.link}`);
}

const load = () => JSON.parse(readFileSync(STATE, "utf8"));

function snapshot(d) {
  const r = sql(`select coalesce(claim_opened_at::text,''), coalesce(claimed_at::text,''), coalesce(provider_id::text,''),
      coalesce(ownership_code,''), coalesce(ownership_code_sent_at::text,''), coalesce(ownership_verified_at::text,''),
      ownership_attempts, coalesce(revoked_at::text,''), coalesce(claimed_by::text,'')
    from public.vendor_listing_drafts where id='${d.id}'`).split("|");
  const [opened, claimed, sp, code, sent, verified, attempts, revoked, user] = r;
  const s = { rawCode: code, key: d.key, label: d.label, opened: !!opened, claimed: !!claimed, saved: !!sp, codeSent: !!sent, verified: !!verified, attempts: Number(attempts), photos: 0, minPhotos: null, description: false, complete: false, status: null, code: sent ? code : null, sp, user, revoked: !!revoked };
  if (sp) {
    const c = sql(`select status, coalesce(abn,'') from public.service_providers where id='${sp}'`).split("|");
    s.status = c[0] || null;
    const lc = sql(`select complete || '|' || photos || '|' || min_photos || '|' || coalesce(description_ok::text,'') from public.listing_completion('${sp}')`).split("|");
    s.complete = /^t/.test(lc[0]); s.photos = Number(lc[1]); s.minPhotos = Number(lc[2]); s.description = /^t/.test(lc[3]);
  }
  s.stage = s.status === "pending_review" ? "submitted" : s.complete ? "complete" : s.photos ? "photos" : s.verified ? "verified" : s.codeSent ? "code sent" : s.saved ? "saved" : s.claimed ? "signed in" : s.opened ? "opened" : "waiting";
  return s;
}

async function detach(s) {
  // Synthetic staging listing only: remove its photos (Storage API), then the listing.
  const names = sql(`select name from storage.objects where bucket_id='portfolio' and owner_id='${s.user}'`).split("\n").filter(Boolean);
  if (names.length) {
    const res = await fetch(`${API}/storage/v1/object/portfolio`, { method: "DELETE", headers: { Authorization: `Bearer ${KEY}`, apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: names }) });
    if (!res.ok) throw new Error(`storage delete ${res.status}`);
  }
  // Revoke the finished claim too, so it can't block or be resumed by the next link (20261208090000).
  sql(`begin; update public.vendor_listing_drafts set revoked_at = now() where provider_id='${s.sp}' and revoked_at is null; delete from public.portfolio_items where provider_id='${s.sp}'; delete from public.reviews where provider_id='${s.sp}'; delete from public.service_providers where id='${s.sp}'; commit;`);
}

function isSynthetic(id) {
  return sql(`select (d.data->>'businessName' like '${PREFIX}%') and d.created_by = u.id from public.vendor_listing_drafts d, auth.users u where d.id='${id}' and u.email='${STAFF_EMAIL}'`) === "t";
}

async function tick(st, prev) {
  const out = [];
  for (const d of st.drafts) {
    let s = snapshot(d);
    if (s.saved && s.rawCode && !s.codeSent && !s.verified && isSynthetic(d.id)) {
      // Same admin action staff take after sending the code in the owner's DM thread.
      sql(`select public.admin_ownership_action('${d.id}', (select id from auth.users where email='${STAFF_EMAIL}'), 'code_sent', 'QA phone check: code shown on the test page', (select ownership_code from public.vendor_listing_drafts where id='${d.id}'))`);
      s = snapshot(d);
    }
    if (s.stage === "submitted" && !st.results[d.key]) {
      const pass = s.verified && s.complete && s.photos >= s.minPhotos && s.description;
      st.results[d.key] = { pass, at: new Date().toISOString(), photos: s.photos, minPhotos: s.minPhotos, attempts: s.attempts, verified: s.verified, description: s.description, complete: s.complete };
      await detach(s);
      st.results[d.key].detached = true;
      s.stage = "submitted";
    }
    const r = st.results[d.key];
    const view = { key: d.key, label: d.label, link: undefined, stage: r ? "done" : s.stage, code: r ? null : s.code, photos: r?.photos ?? s.photos, minPhotos: r?.minPhotos ?? s.minPhotos, attempts: s.attempts, result: r ?? null };
    out.push(view);
    const sig = JSON.stringify([view.stage, view.code, view.photos, view.attempts]);
    if (prev[d.key] !== sig) {
      prev[d.key] = sig;
      console.log(`EVENT ${d.key}: ${view.stage}${view.code ? ` (code ${view.code})` : ""}${view.photos ? `, photos ${view.photos}/${view.minPhotos}` : ""}${r ? (r.pass ? " PASS" : " FAIL " + JSON.stringify(r)) : ""}`);
    }
  }
  writeFileSync(STATE, JSON.stringify(st, null, 2));
  if (process.env.STATUS_OUT) writeFileSync(process.env.STATUS_OUT, JSON.stringify({ updated: new Date().toISOString(), checks: out }, null, 2));
  return out;
}

async function cleanup() {
  const users = sql(`select id from auth.users where email ~ '@example\\.(com|test)$' or id in (select claimed_by from public.vendor_listing_drafts where data->>'businessName' like '${PREFIX}%' and claimed_by is not null)`).split("\n").filter(Boolean);
  const names = sql(`select name from storage.objects where bucket_id in ('portfolio','avatars') and owner_id = any(array[${users.map((u) => `'${u}'`).join(",") || "''"}])`).split("\n").filter(Boolean);
  for (let i = 0; i < names.length; i += 100) {
    for (const bucket of ["portfolio", "avatars"]) {
      await fetch(`${API}/storage/v1/object/${bucket}`, { method: "DELETE", headers: { Authorization: `Bearer ${KEY}`, apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: names.slice(i, i + 100) }) });
    }
  }
  const left = sql(`select count(*) from storage.objects where owner_id = any(array[${users.map((u) => `'${u}'`).join(",") || "''"}])`);
  sql(`begin;
    delete from public.vendor_listing_drafts;
    delete from public.portfolio_items where provider_id in (select id from public.service_providers);
    delete from public.reviews where provider_id in (select id from public.service_providers);
    delete from public.service_providers;
    commit;`);
  for (const u of users) {
    const r = await fetch(`${API}/auth/v1/admin/users/${u}`, { method: "DELETE", headers: { Authorization: `Bearer ${KEY}`, apikey: KEY } });
    if (!r.ok && r.status !== 404) console.log(`user ${u}: ${r.status} ${(await r.text()).slice(0, 120)}`);
  }
  console.log(JSON.stringify({ usersDeleted: users.length, photosDeleted: names.length, storageLeft: Number(left),
    remaining: sql(`select json_build_object('auth_users',(select count(*) from auth.users),'providers',(select count(*) from public.service_providers),'drafts',(select count(*) from public.vendor_listing_drafts),'storage',(select count(*) from storage.objects))`) }));
}

const cmd = process.argv[2];
if (cmd === "prepare") prepare();
else if (cmd === "status") console.log(JSON.stringify(await tick(load(), {}), null, 2));
else if (cmd === "watch") {
  if (!existsSync(STATE)) throw new Error("run prepare first");
  const prev = {};
  for (;;) {
    try { await tick(load(), prev); } catch (e) { console.log(`ERROR ${String(e.message).split("\n")[0]}`); }
    await new Promise((r) => setTimeout(r, 10000));
  }
} else if (cmd === "cleanup") await cleanup();
else console.log("usage: phone-check.mjs prepare|status|watch|cleanup");
