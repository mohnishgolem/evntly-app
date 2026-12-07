import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe } from "@/lib/payments/stripe";
import { reconcilePendingPayments } from "@/lib/payments/server";

// Called every 5 minutes by pg_cron (pg_net); see the payment_reliability
// migration. Authenticated with the shared cron secret in app_settings.
// Records payments Stripe completed that Evntly missed (browser closed while
// the webhook was down) and alerts when confirmed payments never got their
// webhook.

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
  if (!getStripe()) return NextResponse.json({ skipped: "stripe not configured" });

  const results = await reconcilePendingPayments();
  console.info(JSON.stringify({ event: "payments_reconcile", ...results }));
  return NextResponse.json(results);
}
