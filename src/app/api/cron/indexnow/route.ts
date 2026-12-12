import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { LAUNCH_CATEGORIES } from "@/lib/config";
import {
  changedUrls,
  currentFingerprints,
  LISTING_FINGERPRINT_COLUMNS,
  submitToIndexNow,
  type ListingForIndexNow,
} from "@/lib/indexnow";

// Called once a day by pg_cron (pg_net); see the indexnow migration.
// Authenticated with the shared cron secret in app_settings. Sends Bing (via
// IndexNow) the public pages that are new, changed or removed since the last
// run, and remembers what it sent in indexnow_state. Reads public listing
// fields only; contacts no one.

function secretsMatch(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "not configured" }, { status: 503 });

  const { data: setting } = await admin.from("app_settings").select("value").eq("key", "cron_secret").maybeSingle();
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!setting?.value || !secretsMatch(given, setting.value)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Previews and local dev must never submit evntlyapp.com URLs.
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ submitted: 0, skipped: "not production" });
  }

  const [{ data: listings, error: listingsError }, { data: state, error: stateError }] = await Promise.all([
    admin
      .from("service_providers")
      .select(LISTING_FINGERPRINT_COLUMNS)
      .eq("status", "approved")
      .eq("is_demo", false)
      .in("service_type", LAUNCH_CATEGORIES),
    admin.from("indexnow_state").select("url, fingerprint"),
  ]);
  if (listingsError || stateError) {
    console.error("[indexnow] read failed", listingsError?.message ?? stateError?.message);
    return NextResponse.json({ error: "read failed" }, { status: 500 });
  }

  const current = currentFingerprints((listings ?? []) as ListingForIndexNow[]);
  const previous = new Map((state ?? []).map((r) => [r.url, r.fingerprint]));
  const { changed, removed, urls } = changedUrls(current, previous);
  if (urls.length === 0) return NextResponse.json({ submitted: 0 });

  const accepted = await submitToIndexNow(urls).catch((e: unknown) => {
    console.error("[indexnow] submit failed", e instanceof Error ? e.message : e);
    return false;
  });
  // Only remember what was accepted, so a failed day is retried tomorrow.
  if (!accepted) return NextResponse.json({ error: "submit rejected", pending: urls.length }, { status: 502 });

  const now = new Date().toISOString();
  if (changed.length) {
    const { error } = await admin
      .from("indexnow_state")
      .upsert(changed.map((url) => ({ url, fingerprint: current.get(url)!, sent_at: now })));
    if (error) console.error("[indexnow] state upsert failed", error.message);
  }
  if (removed.length) {
    const { error } = await admin.from("indexnow_state").delete().in("url", removed);
    if (error) console.error("[indexnow] state delete failed", error.message);
  }

  console.info(`[indexnow] submitted ${changed.length} changed, ${removed.length} removed`);
  return NextResponse.json({ submitted: urls.length, changed: changed.length, removed: removed.length });
}
