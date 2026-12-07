#!/usr/bin/env node
// Deploy gate: a production build fails unless the database already has
// every migration of the vendor-acquisition release (Dec 2026). Vercel then
// keeps serving the previous deployment, so no app version goes live before
// the database changes it needs.
//
// Runs as part of `npm run build` (before next build), so it can't be skipped by pre-script settings. Enforced when VERCEL_ENV=production (merges to main),
// or anywhere with RELEASE_GATE=on. Skipped for preview/local builds.
// Emergency only (e.g. deliberately redeploying after a database rollback):
// RELEASE_GATE=off in the Vercel production environment, then remove it.
//
// It calls public.release_readiness() (migration 20261207090000) with the
// public key: plain true/false per migration, no data.

import { pathToFileURL } from "node:url";

export const REQUIRED_MIGRATIONS = [
  // #110 (live since 1 Dec): the app writes its pending_user_id column.
  "20261202090000_vendor_draft_pending_owner",
  "20261201100000_claim_ownership_verification",
  "20261202100000_claim_funnel_events",
  "20261203090000_listing_submit_requirements",
  "20261204090000_vendor_discovery",
  "20261205090000_business_email_verification",
  "20261206090000_quote_profile",
  "20261207090000_category_photo_minimum",
  "20261208090000_claim_first",
  "20261214090000_draft_first_invites",
];

export function shouldEnforce(env) {
  if (env.RELEASE_GATE === "off") return false;
  return env.RELEASE_GATE === "on" || env.VERCEL_ENV === "production";
}

/** The required migrations the readiness answer doesn't confirm (anything but `true` counts as missing). */
export function missingMigrations(readiness) {
  const r = readiness && typeof readiness === "object" ? readiness : {};
  return REQUIRED_MIGRATIONS.filter((m) => r[m] !== true);
}

async function fetchReadiness(env, fetchImpl = fetch) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return { error: "NEXT_PUBLIC_SUPABASE_URL and a public key must be set for the build" };
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetchImpl(`${url.replace(/\/$/, "")}/rest/v1/rpc/release_readiness`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 404) return { error: "public.release_readiness() not found: migration 20261207090000 (and the six before it) not applied" };
      if (!res.ok) last = `HTTP ${res.status}`;
      else return { readiness: await res.json() };
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, attempt * 2000));
  }
  return { error: `couldn't reach the database (${last})` };
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} fetchImpl
 * @param {{ log: (...a: unknown[]) => void, error: (...a: unknown[]) => void }} log
 */
export async function runGate(env = process.env, fetchImpl = fetch, log = console) {
  if (!shouldEnforce(env)) {
    log.log(`[release-gate] skipped (VERCEL_ENV=${env.VERCEL_ENV ?? "unset"}${env.RELEASE_GATE ? `, RELEASE_GATE=${env.RELEASE_GATE}` : ""})`);
    return 0;
  }
  const { readiness, error } = await fetchReadiness(env, fetchImpl);
  const missing = error ? REQUIRED_MIGRATIONS : missingMigrations(readiness);
  if (error || missing.length) {
    log.error(`[release-gate] BLOCKED: ${error ?? "database migrations missing"}.`);
    for (const m of missing) log.error(`[release-gate]   missing: ${m}`);
    log.error("[release-gate] Apply them (docs/vendor-acquisition/RELEASE-HANDOVER.md), reload the schema cache, then redeploy. The previous deployment stays live.");
    return 1;
  }
  log.log(`[release-gate] OK: all ${REQUIRED_MIGRATIONS.length} release migrations are installed.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await runGate());
}
