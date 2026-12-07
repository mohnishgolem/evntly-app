import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { getStripe } from "@/lib/payments/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { dispatchStripeEvent } from "@/lib/payments/server";
import { recordError } from "@/lib/error-report";

// Stripe → Evntly. Every event is signature-checked, recorded once in
// stripe_webhook_events, and a transient failure returns 500 so Stripe
// retries. Payments are also confirmed from the browser and a reconcile
// sweep (see confirmCheckoutSession); all three share one idempotent path.
//
// A refused delivery is logged to stripe_webhook_rejections (reason code,
// sizes and user agent only: never the body, signature or secrets) and
// raises one admin alert per reason per day.
//
// STRIPE_WEBHOOK_SECRET: the platform endpoint (checkout, charges, transfers).
// STRIPE_CONNECT_WEBHOOK_SECRET: the "connected accounts" endpoint
// (account.updated) — both can point at this same URL.

type Rejection = "stripe_not_configured" | "no_webhook_secret" | "missing_signature" | "bad_signature";

async function verify(request: NextRequest, body: string): Promise<{ event: Stripe.Event } | { rejected: Rejection }> {
  const stripe = getStripe();
  if (!stripe) return { rejected: "stripe_not_configured" };
  const signature = request.headers.get("stripe-signature");
  if (!signature) return { rejected: "missing_signature" };
  const secrets = [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(
    (s): s is string => !!s
  );
  if (!secrets.length) return { rejected: "no_webhook_secret" };
  for (const secret of secrets) {
    try {
      return { event: await stripe.webhooks.constructEventAsync(body, signature, secret) };
    } catch {
      // try the next secret
    }
  }
  return { rejected: "bad_signature" };
}

async function logRejection(request: NextRequest, reason: Rejection, bodyBytes: number) {
  const record = {
    reason,
    signature_present: request.headers.has("stripe-signature"),
    body_bytes: bodyBytes,
    user_agent: (request.headers.get("user-agent") ?? "").slice(0, 200) || null,
  };
  console.warn(JSON.stringify({ event: "stripe_webhook_rejected", ...record }));
  const admin = createAdminClient();
  await admin?.from("stripe_webhook_rejections").insert(record);
  // Stripe always signs its calls, so a missing signature is someone else
  // probing the URL: keep the audit row above, but don't alert. Unless it
  // claims to be Stripe: then something may be stripping the header, so alert.
  // A wrong signature (or missing config) can mean a broken secret: alerts.
  if (reason === "missing_signature" && !(record.user_agent ?? "").startsWith("Stripe/")) return;
  // recordError groups by message, so this alerts once per reason per day.
  await recordError({ source: "server", message: `Stripe webhook rejected: ${reason}`, route: "/api/stripe/webhook" });
}

export async function POST(request: NextRequest) {
  const body = await request.text();
  const verified = await verify(request, body);
  if ("rejected" in verified) {
    await logRejection(request, verified.rejected, Buffer.byteLength(body));
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  const { event } = verified;

  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "Not configured" }, { status: 503 });

  // Idempotency: Stripe can deliver an event more than once.
  const { data: seen } = await admin
    .from("stripe_webhook_events")
    .select("processed_at")
    .eq("event_id", event.id)
    .maybeSingle();
  if (seen?.processed_at) return NextResponse.json({ received: true, duplicate: true });
  if (!seen) await admin.from("stripe_webhook_events").insert({ event_id: event.id, type: event.type });

  try {
    const result = await dispatchStripeEvent(event);
    // A payment that fails verification won't pass on a retry: it's
    // recorded and alerted, and Stripe is told to stop retrying.
    const rejected = result && typeof result === "object" && "status" in result && result.status === "rejected";
    await admin
      .from("stripe_webhook_events")
      .update({ processed_at: new Date().toISOString(), error: rejected ? `rejected: ${result.reason}` : null })
      .eq("event_id", event.id);
    return NextResponse.json({ received: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await admin.from("stripe_webhook_events").update({ error: message.slice(0, 1000) }).eq("event_id", event.id);
    await recordError({ source: "server", message: `Stripe webhook ${event.type} failed: ${message}`, route: "/api/stripe/webhook" });
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
