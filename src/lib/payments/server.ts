import "server-only";
import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe } from "@/lib/payments/stripe";
import { CURRENCY, DEFAULT_COMMISSION_BPS, formatAud, planRefund } from "@/lib/payments/money";
import { notify } from "@/lib/email";
import { recordError } from "@/lib/error-report";
import type { Database } from "@/lib/supabase/database.types";
import { BANK_DAYS_MAX, BANK_DAYS_MIN, bankArrivalText } from "@/lib/payments/payout-timing";
import {
  LAUNCH_OFFER_CAP,
  LAUNCH_OFFER_CENTS,
  chargedCents,
  discountFits,
  launchOfferOpen,
  stripePayoutCents,
  topupAfterFullRefund,
} from "@/lib/payments/launch-offer";
import {
  cappedDiscountCents,
  checkCodeRules,
  codeFaceValueCents,
  codeProblemText,
  commissionCapCents,
  discountLabel,
  isToppedUp,
  normalizeCode,
  rankDiscounts,
  CODE_PATTERN,
  type CodeProblem,
  type DiscountKind,
  type DiscountOption,
} from "@/lib/payments/discounts";
import { sessionDiscountOf } from "@/lib/payments/session-discount";

// Everything here runs with the service role and moves money, so every
// function re-derives eligibility from the database rather than trusting
// its caller. Parties never reach these directly — server actions and the
// Stripe webhook call them after their own checks.

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;
export type Milestone = Database["public"]["Tables"]["payment_milestones"]["Row"];
export type Plan = Database["public"]["Tables"]["payment_plans"]["Row"];

function requireAdmin(): Admin {
  const admin = createAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return admin;
}

export async function logPaymentEvent(
  admin: Admin,
  planId: string,
  milestoneId: string | null,
  role: "vendor" | "customer" | "admin" | "system",
  event: string,
  detail: Record<string, unknown> = {},
  actorUserId: string | null = null
) {
  await admin.from("payment_events").insert({
    plan_id: planId,
    milestone_id: milestoneId,
    actor_user_id: actorUserId,
    actor_role: role,
    event,
    detail: detail as Database["public"]["Tables"]["payment_events"]["Insert"]["detail"],
  });
}

/**
 * Audit trail for an admin's money action: who did what to which record,
 * before and after. Written with the service role; only admins can read it.
 */
export async function auditPaymentAction(
  admin: Admin,
  actorUserId: string,
  action: string,
  target: { table: string; id: string },
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null
) {
  await admin.from("admin_audit_log").insert({
    actor_user_id: actorUserId,
    action: `payments.${action}`,
    target_table: target.table,
    target_id: target.id,
    old_value: before as Database["public"]["Tables"]["admin_audit_log"]["Insert"]["old_value"],
    new_value: after as Database["public"]["Tables"]["admin_audit_log"]["Insert"]["new_value"],
  });
}

// ── Settings ─────────────────────────────────────────────────────────────

export type PaymentsStatus = { enabled: boolean; testMode: boolean; commissionBps: number; reason?: string };

/** Payments are live only with Stripe keys AND the admin switch on. */
export async function getPaymentsStatus(): Promise<PaymentsStatus> {
  const key = process.env.STRIPE_SECRET_KEY;
  const testMode = !key?.startsWith("sk_live_");
  const admin = createAdminClient();
  if (!admin) return { enabled: false, testMode, commissionBps: DEFAULT_COMMISSION_BPS, reason: "Server key missing" };
  const { data } = await admin.from("app_settings").select("key, value").in("key", ["payments_enabled", "commission_bps"]);
  const settings = new Map((data ?? []).map((r) => [r.key, r.value]));
  const bps = Number(settings.get("commission_bps") ?? DEFAULT_COMMISSION_BPS);
  const commissionBps = Number.isInteger(bps) && bps >= 0 && bps <= 3000 ? bps : DEFAULT_COMMISSION_BPS;
  if (!key) return { enabled: false, testMode, commissionBps, reason: "Stripe isn't connected yet" };
  if (!process.env.STRIPE_WEBHOOK_SECRET) return { enabled: false, testMode, commissionBps, reason: "Stripe webhook secret missing" };
  // The in-app payment form loads Stripe.js with the publishable key.
  if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
    return { enabled: false, testMode, commissionBps, reason: "Stripe publishable key missing" };
  }
  if (settings.get("payments_enabled") !== "true") return { enabled: false, testMode, commissionBps, reason: "Payments are switched off" };
  return { enabled: true, testMode, commissionBps };
}

export type LaunchOfferStatus = { enabled: boolean; open: boolean; taken: number; cap: number; cents: number };

/** The launch offer applies while the admin switch is on, before its end date, and while places are left. */
export async function getLaunchOfferStatus(): Promise<LaunchOfferStatus> {
  const admin = createAdminClient();
  const base = { cap: LAUNCH_OFFER_CAP, cents: LAUNCH_OFFER_CENTS };
  if (!admin) return { enabled: false, open: false, taken: 0, ...base };
  const [{ data: setting }, { data: taken }] = await Promise.all([
    admin.from("app_settings").select("value").eq("key", "launch_offer_enabled").maybeSingle(),
    admin.rpc("launch_offer_taken"),
  ]);
  const enabled = setting?.value === "true";
  const count = typeof taken === "number" ? taken : 0;
  return { enabled, open: enabled && launchOfferOpen(new Date()) && count < LAUNCH_OFFER_CAP, taken: count, ...base };
}

// ── Vendor connected accounts ────────────────────────────────────────────

/** Mirrors a Stripe account into stripe_accounts, then releases anything that was waiting on it. */
export async function syncConnectedAccount(account: Stripe.Account) {
  const admin = requireAdmin();
  const { data: existing } = await admin
    .from("stripe_accounts")
    .select("user_id, transfers_active")
    .eq("account_id", account.id)
    .maybeSingle();
  // Only accounts we created (and recorded) are trusted; metadata alone isn't.
  if (!existing) return;

  const transfersActive = account.capabilities?.transfers === "active";
  await admin
    .from("stripe_accounts")
    .update({
      details_submitted: !!account.details_submitted,
      transfers_active: transfersActive,
      payouts_enabled: !!account.payouts_enabled,
      requirements_due: account.requirements?.currently_due ?? [],
      disabled_reason: account.requirements?.disabled_reason ?? null,
    })
    .eq("account_id", account.id);

  if (transfersActive) await releaseEligibleForVendor(existing.user_id);
  if (transfersActive && !existing.transfers_active) await notifyCustomersPaymentOpen(existing.user_id);
}

/**
 * The vendor just finished payout setup: customers who were told "we'll
 * email you when you can pay" hear that they can now.
 */
async function notifyCustomersPaymentOpen(vendorUserId: string) {
  const admin = requireAdmin();
  const { data: plans } = await admin
    .from("payment_plans")
    .select("*")
    .eq("vendor_user_id", vendorUserId)
    .in("status", ["agreed", "active"]);
  for (const plan of plans ?? []) {
    const { data: unpaid } = await admin
      .from("payment_milestones")
      .select("id")
      .eq("plan_id", plan.id)
      .in("funding_status", ["unfunded", "failed"])
      .neq("work_status", "cancelled")
      .limit(1);
    if (!unpaid?.length) continue;
    await notifyParty(admin, plan, "customer", {
      subject: "You can now pay through Evntly",
      heading: "Your booking is ready for payment",
      lines: [
        "Your vendor has finished setting up payouts, so you can now pay your booking through Evntly.",
        "Payments are held by Evntly and released to the vendor as agreed in your payment plan.",
      ],
    });
  }
}

/** Returns the vendor's connected account id, creating an Express account the first time. */
export async function ensureConnectedAccount(userId: string, email: string) {
  const admin = requireAdmin();
  const stripe = getStripe();
  if (!stripe) throw new Error("Stripe isn't connected yet.");

  const { data: row } = await admin.from("stripe_accounts").select("account_id").eq("user_id", userId).maybeSingle();
  if (row) return row.account_id;

  // Express account: Stripe hosts onboarding/identity checks and the payout
  // dashboard; Evntly is liable for refunds/chargebacks (it holds the funds).
  const account = await stripe.accounts.create(
    {
      country: "AU",
      email,
      controller: {
        fees: { payer: "application" },
        losses: { payments: "application" },
        stripe_dashboard: { type: "express" },
        requirement_collection: "stripe",
      },
      capabilities: { transfers: { requested: true } },
      business_profile: { product_description: "Event services booked through Evntly" },
      metadata: { evntly_user_id: userId },
    },
    // One key per attempt, not per vendor: Stripe replays a key's first reply,
    // errors included, for 24 hours, so a fixed key kept a vendor stuck on the
    // first failure even after the cause was fixed. Nothing is stored when
    // creation fails, so a fresh attempt is safe.
    { idempotencyKey: `connect-account-${userId}-${crypto.randomUUID()}` }
  );
  const { error } = await admin.from("stripe_accounts").insert({ user_id: userId, account_id: account.id });
  if (error) {
    // Two clicks raced and the other one saved its account first: use that one.
    const { data: saved } = await admin.from("stripe_accounts").select("account_id").eq("user_id", userId).maybeSingle();
    if (saved) return saved.account_id;
    throw new Error(error.message);
  }
  return account.id;
}

// ── Payouts (transfers to the vendor) ────────────────────────────────────

/**
 * Pays the vendor's share of one milestone if — and only if — the database
 * says it's releasable right now (claim_milestone_payout locks the row and
 * flips it to 'processing', so two callers can never both transfer it).
 */
export async function releaseMilestone(milestoneId: string): Promise<{ released: boolean; error?: string }> {
  const admin = requireAdmin();
  const stripe = getStripe();
  if (!stripe) return { released: false, error: "Stripe isn't connected yet." };

  const { data: claimed } = await admin.rpc("claim_milestone_payout", { p_milestone_id: milestoneId });
  const m = claimed?.[0];
  if (!m) return { released: false };

  const { data: plan } = await admin.from("payment_plans").select("*").eq("id", m.plan_id).single();
  const { data: account } = await admin
    .from("stripe_accounts")
    .select("account_id")
    .eq("user_id", plan!.vendor_user_id)
    .single();
  // A payment partly refunded before release pays the vendor their share of
  // what's left. A launch-offer payment pays their full share less the
  // discount, which Evntly sends them separately (Stripe can't transfer more
  // than the customer paid).
  const payout = stripePayoutCents(m, plan!.commission_bps);

  let transfer: Stripe.Transfer;
  try {
    transfer = await stripe.transfers.create(
      {
        amount: payout,
        currency: CURRENCY,
        destination: account!.account_id,
        source_transaction: m.charge_id!,
        transfer_group: plan!.transfer_group,
        description: `Evntly payout: ${m.name}`,
        metadata: { milestone_id: m.id, plan_id: plan!.id },
      },
      // One key per claim: a retried request can't create a second transfer.
      { idempotencyKey: `payout-${m.id}-${m.updated_at}` }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await admin.from("payment_milestones").update({ payout_status: "failed", last_error: message.slice(0, 500) }).eq("id", m.id);
    await logPaymentEvent(admin, plan!.id, m.id, "system", "payout_failed", { error: message.slice(0, 500) });
    await recordError({ source: "server", message: `Payout failed for milestone ${m.id}: ${message}` });
    return { released: false, error: "The payout couldn't be sent. Evntly support has been notified." };
  }

  // The money has moved. From here on nothing may mark the payout failed:
  // bookkeeping problems are logged, and the transfer.created webhook
  // reconciles the row if this write didn't land.
  await admin
    .from("payment_milestones")
    .update({ payout_status: "paid", transfer_id: transfer.id, payout_cents: payout, paid_out_at: new Date().toISOString() })
    .eq("id", m.id);
  try {
    await logPaymentEvent(admin, plan!.id, m.id, "system", "payout_sent", { payout_cents: payout, transfer_id: transfer.id });
    await completePlanIfDone(admin, plan!.id);
    await notifyParty(admin, plan!, "vendor", {
      subject: `${formatAud(payout)} released for "${m.name}"`,
      heading: "Payment released",
      lines: [
        `${formatAud(payout)} for "${m.name}" is on its way to your Stripe account (the milestone amount less Evntly's commission).`,
        `Stripe pays it to your bank on your payout schedule: estimated ${bankArrivalText(new Date())}.`,
        ...(isToppedUp(m.discount_kind, m.discount_cents)
          ? [
              `The customer had Evntly's ${formatAud(m.discount_cents)} launch offer, which Evntly pays for, not you: we'll send you the other ${formatAud(m.discount_cents)} separately by bank transfer and be in touch to arrange it.`,
            ]
          : []),
      ],
    });
  } catch (err) {
    await recordError({ source: "server", message: `Post-payout bookkeeping failed for ${m.id}: ${String(err)}` });
  }
  return { released: true };
}

/** Retries every releasable milestone for a vendor (e.g. after they finish onboarding). */
export async function releaseEligibleForVendor(vendorUserId: string) {
  const admin = requireAdmin();
  const { data: plans } = await admin
    .from("payment_plans")
    .select("id")
    .eq("vendor_user_id", vendorUserId)
    .in("status", ["agreed", "active"]);
  if (!plans?.length) return;
  const { data: milestones } = await admin
    .from("payment_milestones")
    .select("id")
    .in("plan_id", plans.map((p) => p.id))
    .eq("funding_status", "funded")
    .in("payout_status", ["not_started"]);
  for (const m of milestones ?? []) await releaseMilestone(m.id);
}

/** Releases the deposit on a booking (called when the vendor confirms it). */
export async function releaseDepositForBooking(bookingId: string) {
  const admin = createAdminClient();
  if (!admin || !getStripe()) return;
  const { data: plan } = await admin.from("payment_plans").select("id").eq("booking_id", bookingId).maybeSingle();
  if (!plan) return;
  const { data: deposit } = await admin
    .from("payment_milestones")
    .select("id")
    .eq("plan_id", plan.id)
    .eq("kind", "deposit")
    .maybeSingle();
  if (deposit) await releaseMilestone(deposit.id);
}

async function completePlanIfDone(admin: Admin, planId: string) {
  const { data: open } = await admin
    .from("payment_milestones")
    .select("id")
    .eq("plan_id", planId)
    .neq("payout_status", "paid")
    .neq("work_status", "cancelled")
    .limit(1);
  if (!open?.length) {
    await admin.from("payment_plans").update({ status: "completed" }).eq("id", planId);
    await logPaymentEvent(admin, planId, null, "system", "plan_completed");
    // A referred customer's or vendor's completed booking earns their
    // referrer Evntly credit (once; the database checks every rule).
    const { data: given, error } = await admin.rpc("grant_referral_rewards", { p_plan_id: planId });
    if (error) await recordError({ source: "server", message: `grant_referral_rewards failed for plan ${planId}: ${error.message}` });
    else if (given) await logPaymentEvent(admin, planId, null, "system", "referral_rewarded", { rewards: given });
  }
}

// ── Customer payments (Checkout) ─────────────────────────────────────────

/**
 * Returns the customer's Stripe customer id, creating one the first time.
 * Saved cards hang off it. A stored id that Stripe doesn't know (made with
 * the test key, or deleted) is replaced, so switching from test to live
 * keys can't leave a customer unable to pay.
 */
async function ensureStripeCustomer(admin: Admin, stripe: Stripe, userId: string, email: string | undefined) {
  const { data: row } = await admin.from("stripe_customers").select("customer_id").eq("user_id", userId).maybeSingle();
  if (row) {
    const existing = await stripe.customers.retrieve(row.customer_id).catch((err: unknown) => {
      if ((err as { code?: string }).code === "resource_missing") return null;
      throw err;
    });
    if (existing && !existing.deleted) return row.customer_id;
  }
  const customer = await stripe.customers.create(
    { email, metadata: { evntly_user_id: userId } },
    // One key per attempt: Stripe replays a key's first reply, errors
    // included, for 24 hours (the same trap as payout setup, see
    // ensureConnectedAccount). Nothing is stored when creation fails.
    { idempotencyKey: `customer-${userId}-${crypto.randomUUID()}` }
  );
  await admin.from("stripe_customers").upsert({ user_id: userId, customer_id: customer.id });
  return customer.id;
}

/**
 * For account deletion: deletes the user's Stripe customer, which removes
 * their saved cards, and forgets the mapping. Payment records are kept:
 * Stripe retains the charges and refunds, and payment_milestones /
 * payment_events keep Evntly's booking payment history.
 */
export async function removeStripeCustomerData(userId: string): Promise<{ removed: boolean; error?: string }> {
  const admin = requireAdmin();
  const { data: row } = await admin.from("stripe_customers").select("customer_id").eq("user_id", userId).maybeSingle();
  if (!row) return { removed: false };
  const stripe = getStripe();
  if (!stripe) return { removed: false, error: "Stripe isn't connected, so saved cards can't be removed yet." };
  try {
    await stripe.customers.del(row.customer_id);
  } catch (err) {
    // Already gone, or made with the other (test/live) key: nothing to delete.
    if ((err as { code?: string }).code !== "resource_missing") {
      return { removed: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  await admin.from("stripe_customers").delete().eq("user_id", userId);
  return { removed: true };
}

/**
 * Creates (or reuses) the Checkout Session behind the in-app payment sheet
 * and returns its client secret. The sheet draws Evntly's own summary and
 * buttons around Stripe's Payment Element (Checkout Elements), so card
 * details still go only to Stripe.
 * The caller must already have checked the user is signed in; this checks
 * they're the customer on the plan and that the milestone can be paid now.
 */
export type CheckoutResult = {
  clientSecret?: string;
  discountCents?: number;
  discountLabel?: string;
  /** Why the code the customer typed wasn't applied. */
  codeError?: string;
  error?: string;
};

export async function createMilestoneCheckout(
  milestoneId: string,
  userId: string,
  opts: { code?: string } = {}
): Promise<CheckoutResult> {
  const status = await getPaymentsStatus();
  if (!status.enabled) return { error: "Online payments aren't switched on yet." };
  const admin = requireAdmin();
  const stripe = getStripe()!;

  const { data: m } = await admin.from("payment_milestones").select("*").eq("id", milestoneId).maybeSingle();
  if (!m) return { error: "Payment not found." };
  const { data: plan } = await admin.from("payment_plans").select("*").eq("id", m.plan_id).single();
  if (!plan || plan.customer_user_id !== userId) return { error: "Payment not found." };
  if (!["agreed", "active"].includes(plan.status)) return { error: "Agree to the payment plan first." };
  if (!["unfunded", "failed"].includes(m.funding_status)) return { error: "This payment is already paid or in progress." };
  if (["cancelled", "disputed"].includes(m.work_status)) return { error: "This payment is on hold." };

  // Deposit first: later milestones can't be paid until it is.
  if (m.kind !== "deposit") {
    const { data: deposit } = await admin
      .from("payment_milestones")
      .select("funding_status")
      .eq("plan_id", plan.id)
      .eq("kind", "deposit")
      .maybeSingle();
    if (deposit && deposit.funding_status !== "funded") return { error: "Pay the booking deposit first." };
  }

  // The vendor must be able to receive the money before we take it.
  const { data: account } = await admin
    .from("stripe_accounts")
    .select("transfers_active")
    .eq("user_id", plan.vendor_user_id)
    .maybeSingle();
  if (!account?.transfers_active) {
    return { error: "The vendor is still setting up payouts. We've let them know — try again soon." };
  }

  // Reuse an open session so double-clicks, retries after a declined card
  // and reopening the sheet never create a second payment. An open session
  // from an older form (the redirect page or embedded form) is closed first,
  // so only the session recorded on the milestone can ever be paid.
  // A typed discount code always opens a fresh checkout (at the new price),
  // after closing the open one.
  const typedCode = opts.code != null ? normalizeCode(opts.code) : null;
  if (m.checkout_session_id) {
    const existing = await stripe.checkout.sessions.retrieve(m.checkout_session_id).catch(() => null);
    const paidAlready = async () => {
      await confirmCheckoutSession(m.checkout_session_id!, { source: "reconcile" });
      return { error: "This payment has already been made and is being confirmed. Refresh the page in a minute." };
    };
    // Paid a moment ago but not recorded yet (webhook delayed): record it
    // rather than open a second payment.
    if (existing?.status === "complete") return paidAlready();
    if (existing?.status === "open") {
      if (!typedCode && existing.ui_mode === "elements" && existing.client_secret) {
        const kept = m.amount_cents - (existing.amount_total ?? m.amount_cents);
        return {
          clientSecret: existing.client_secret,
          discountCents: kept,
          ...(kept > 0 ? { discountLabel: await labelFor(admin, existing.metadata?.discount_kind ?? "launch_offer", existing.metadata?.discount_code_id) } : {}),
        };
      }
      try {
        await stripe.checkout.sessions.expire(existing.id);
      } catch {
        // It may have been paid in the meantime.
        const again = await stripe.checkout.sessions.retrieve(existing.id).catch(() => null);
        if (again?.status === "complete") return paidAlready();
        return { error: "We couldn't update the payment form. Please try again." };
      }
    }
  }

  const { data: booking } = await admin
    .from("bookings")
    .select("id, provider_name, event_date")
    .eq("id", plan.booking_id)
    .single();
  const { data: customer } = await admin.auth.admin.getUserById(userId);
  const customerId = await ensureStripeCustomer(admin, stripe, userId, customer.user?.email ?? undefined);

  // One discount per payment, whichever saves most: reserve it for this
  // checkout (or clear an old reservation). The launch offer holds one of its
  // few places until shortly after the session expires. Credit and code uses
  // are held for two hours more, so a payment made just before expiry whose
  // confirmation arrives late can't have its credit or code use taken twice.
  const expiresAt = Math.floor(Date.now() / 1000) + 30 * 60;
  const until = new Date((expiresAt + 10 * 60) * 1000).toISOString();
  const longUntil = new Date((expiresAt + 2 * 60 * 60) * 1000).toISOString();
  const { options, codeProblem, codeMinTotal, codeText } = await discountOptions(admin, { m, plan, userId, typedCode });
  let discountCents = 0;
  let discountKind: DiscountKind | null = null;
  let discountCodeId: string | null = null;
  let codeRefused = false;
  for (const option of rankDiscounts(options)) {
    const claimed =
      option.kind === "launch_offer"
        ? await admin.rpc("claim_launch_offer", { p_milestone_id: m.id, p_amount_cents: option.cents, p_cap: LAUNCH_OFFER_CAP, p_until: until })
        : await admin.rpc("claim_checkout_discount", {
            p_milestone_id: m.id,
            p_kind: option.kind,
            p_amount_cents: option.cents,
            p_code_id: option.codeId ?? null,
            p_until: longUntil,
          });
    if (claimed.error) throw new Error(`claim ${option.kind} discount: ${claimed.error.message}`);
    if (typeof claimed.data === "number" && claimed.data > 0) {
      discountCents = claimed.data;
      discountKind = option.kind;
      discountCodeId = option.codeId ?? null;
      break;
    }
    if (option.kind === "code") codeRefused = true;
  }
  if (!discountKind) {
    // Nothing applies: clear any reservation left from an earlier checkout.
    const { error: clearError } = await admin.rpc("claim_launch_offer", { p_milestone_id: m.id, p_amount_cents: 0, p_cap: LAUNCH_OFFER_CAP, p_until: until });
    if (clearError) throw new Error(`clear discount: ${clearError.message}`);
  }
  let codeError: string | undefined;
  if (typedCode) {
    if (codeProblem) codeError = codeProblemText(codeProblem, { minTotalCents: codeMinTotal });
    else if (discountKind !== "code") {
      codeError = !codeRefused && discountKind ? codeProblemText("smaller") : codeProblemText("unavailable");
    }
  }
  const label = discountKind ? discountLabel(discountKind, codeText) : undefined;
  const chargeCents = m.amount_cents - discountCents;

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    // Payment state still changes only from the webhook.
    ui_mode: "elements",
    customer: customerId,
    // Shows cards saved earlier and offers to save this one.
    saved_payment_method_options: { payment_method_save: "enabled" },
    // Methods come from the Stripe dashboard; exclude bank debits and
    // pay-later options, which can fail days after we've paid the vendor.
    excluded_payment_method_types: ["au_becs_debit", "payto", "pay_by_bank", "afterpay_clearpay", "zip", "klarna"],
    client_reference_id: m.id,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: CURRENCY,
          unit_amount: chargeCents,
          product_data: {
            name: `${booking?.provider_name ?? "Vendor"} — ${m.name}`,
            description:
              (discountKind === "launch_offer"
                ? `${formatAud(m.amount_cents)} less Evntly's ${formatAud(discountCents)} launch offer. `
                : discountCents > 0
                  ? `${formatAud(m.amount_cents)} less ${formatAud(discountCents)} (${label}). `
                  : "") +
              (m.kind === "deposit"
                ? "Booking deposit. Held by Evntly and released to the vendor when they confirm your booking."
                : "Held by Evntly and released to the vendor when you approve this milestone."),
          },
        },
      },
    ],
    payment_intent_data: {
      transfer_group: plan.transfer_group,
      description: `Evntly booking ${plan.booking_id}: ${m.name}`,
      metadata: { milestone_id: m.id, plan_id: plan.id, booking_id: plan.booking_id, ...discountMetadata(discountCents, discountKind, discountCodeId) },
    },
    metadata: { milestone_id: m.id, plan_id: plan.id, ...discountMetadata(discountCents, discountKind, discountCodeId) },
    expires_at: expiresAt,
  });

  await admin.from("payment_milestones").update({ checkout_session_id: session.id }).eq("id", m.id);
  await logPaymentEvent(admin, plan.id, m.id, "customer", "checkout_started");
  if (!session.client_secret) throw new Error(`Session ${session.id} has no client secret`);
  return { clientSecret: session.client_secret, discountCents, ...(label ? { discountLabel: label } : {}), ...(codeError ? { codeError } : {}) };
}

/** The discount a checkout was opened with, carried on the session so confirming it can check the amount. */
function discountMetadata(cents: number, kind: DiscountKind | null, codeId: string | null): Record<string, string> {
  return {
    discount_cents: String(cents),
    ...(kind ? { discount_kind: kind } : {}),
    ...(codeId ? { discount_code_id: codeId } : {}),
    // Read by older deployments while a release rolls out.
    launch_offer_cents: kind === "launch_offer" ? String(cents) : "0",
  };
}

async function labelFor(admin: Admin, kind: string, codeId: string | null | undefined) {
  if (kind !== "code" || !codeId) return discountLabel(kind);
  const { data } = await admin.from("discount_codes").select("code").eq("id", codeId).maybeSingle();
  return discountLabel(kind, data?.code);
}

async function appSettingNumber(admin: Admin, key: string, fallback: number) {
  const { data } = await admin.from("app_settings").select("value").eq("key", key).maybeSingle();
  const n = Number(data?.value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/**
 * Every discount this payment could have, at what it would save. The
 * database re-checks each one when it's reserved.
 */
async function discountOptions(
  admin: Admin,
  { m, plan, userId, typedCode }: { m: Milestone; plan: Plan; userId: string; typedCode: string | null }
): Promise<{ options: DiscountOption[]; codeProblem: CodeProblem | null; codeMinTotal?: number; codeText: string | null }> {
  const options: DiscountOption[] = [];
  let codeProblem: CodeProblem | null = null;
  let codeMinTotal: number | undefined;
  let codeText: string | null = null;

  // A code typed now, or one applied to this payment in an earlier checkout.
  let code: Database["public"]["Tables"]["discount_codes"]["Row"] | null = null;
  if (typedCode != null) {
    if (!CODE_PATTERN.test(typedCode)) codeProblem = "format";
    else {
      const { data } = await admin.from("discount_codes").select("*").eq("code", typedCode).maybeSingle();
      if (!data) codeProblem = "unknown";
      code = data;
    }
  } else if (m.discount_kind === "code" && m.discount_code_id) {
    const { data } = await admin.from("discount_codes").select("*").eq("id", m.discount_code_id).maybeSingle();
    code = data;
  }
  if (code) {
    codeText = code.code;
    const problem = checkCodeRules(code, plan.total_cents ?? 0, new Date());
    if (problem) {
      if (typedCode != null) codeProblem = problem;
      codeMinTotal = code.min_total_cents;
    } else {
      options.push({ kind: "code", cents: cappedDiscountCents(codeFaceValueCents(code, m.amount_cents), m.amount_cents, plan.commission_bps), codeId: code.id });
    }
  }

  const referralsOn = (await admin.from("app_settings").select("value").eq("key", "referrals_enabled").maybeSingle()).data?.value === "true";
  if (referralsOn) {
    const { data: referral } = await admin.from("referrals").select("id").eq("referee_user_id", userId).maybeSingle();
    if (referral) {
      const friendCents = await appSettingNumber(admin, "referral_friend_cents", 2000);
      options.push({ kind: "referral", cents: cappedDiscountCents(friendCents, m.amount_cents, plan.commission_bps) });
    }
  }

  const { data: balance } = await admin.rpc("credit_balance", { p_user_id: userId, p_except_milestone: m.id });
  if (typeof balance === "number" && balance > 0) {
    options.push({ kind: "credit", cents: cappedDiscountCents(balance, m.amount_cents, plan.commission_bps) });
  }

  const offer = await getLaunchOfferStatus();
  if (offer.open && discountFits(m.amount_cents, plan.commission_bps)) options.push({ kind: "launch_offer", cents: LAUNCH_OFFER_CENTS });

  return { options, codeProblem, codeMinTotal, codeText };
}

// ── Confirming a payment ─────────────────────────────────────────────────
//
// One path records a customer's payment, whoever notices it first:
//   * "webhook"   — Stripe's checkout.session.* event (signature-checked),
//   * "browser"   — the payment sheet, right after Stripe confirms the card,
//   * "reconcile" — the every-few-minutes sweep, for a closed browser while
//                   the webhook is down.
// Each re-reads the session and PaymentIntent from Stripe where it matters,
// checks them against the milestone, then claims the milestone with one
// conditional UPDATE. Only the caller whose UPDATE changed the row sends the
// emails and starts the payout, so two paths racing can't double anything.

export type ConfirmSource = "webhook" | "browser" | "reconcile";
export type ConfirmResult =
  | { status: "funded"; milestoneId: string; newly: boolean }
  | { status: "processing" | "open" | "expired" | "failed"; milestoneId: string }
  | { status: "ignored" }
  | { status: "rejected"; reason: string; milestoneId?: string };

const PAYABLE = ["unfunded", "failed", "processing"];

async function rejectPayment(
  admin: Admin,
  source: ConfirmSource,
  reason: string,
  sessionId: string,
  m?: { id: string; plan_id: string }
): Promise<ConfirmResult> {
  // No card data, amounts or emails: the reason code and Stripe ids only.
  if (m) await logPaymentEvent(admin, m.plan_id, m.id, "system", "payment_verification_failed", { reason, source, session_id: sessionId });
  console.warn(JSON.stringify({ event: "payment_verification_failed", reason, source, session_id: sessionId, milestone_id: m?.id ?? null }));
  await recordError({ source: "server", message: `Payment verification failed (${reason}) via ${source} for session ${sessionId}`, route: "payments/confirm" });
  return { status: "rejected", reason, milestoneId: m?.id };
}

/**
 * Records a Checkout Session's payment on its milestone if, and only if,
 * Stripe says it's paid and it matches what Evntly asked for. Safe to call
 * any number of times from any source. Throws only on transient errors
 * (Stripe or the database unreachable), so a webhook gets retried.
 */
export async function confirmCheckoutSession(
  input: Stripe.Checkout.Session | string,
  opts: { source: ConfirmSource; customerUserId?: string }
): Promise<ConfirmResult> {
  const admin = requireAdmin();
  const stripe = getStripe();
  if (!stripe) throw new Error("Stripe isn't connected.");
  const session = typeof input === "string" ? await stripe.checkout.sessions.retrieve(input) : input;
  const milestoneId = session.metadata?.milestone_id ?? session.client_reference_id;
  if (!milestoneId) return { status: "ignored" }; // not an Evntly milestone payment

  const { data: m } = await admin.from("payment_milestones").select("*").eq("id", milestoneId).maybeSingle();
  if (!m) return rejectPayment(admin, opts.source, "unknown_milestone", session.id);
  const { data: plan } = await admin.from("payment_plans").select("*").eq("id", m.plan_id).single();
  if (!plan) return rejectPayment(admin, opts.source, "unknown_plan", session.id, m);
  if (opts.customerUserId && plan.customer_user_id !== opts.customerUserId) {
    return rejectPayment(admin, opts.source, "not_plan_customer", session.id, m);
  }

  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;

  // Already recorded (by another path, or an earlier delivery of this event).
  if (m.funding_status === "funded" || m.funding_status === "refunded" || m.funding_status === "partially_refunded") {
    if (piId && m.payment_intent_id === piId) {
      if (opts.source === "webhook" && !m.webhook_confirmed_at) {
        await admin.from("payment_milestones").update({ webhook_confirmed_at: new Date().toISOString() }).eq("id", m.id);
      }
      return { status: "funded", milestoneId: m.id, newly: false };
    }
    // A second, different payment for a milestone that's already paid.
    return rejectPayment(admin, opts.source, "milestone_already_paid", session.id, m);
  }

  if (m.checkout_session_id !== session.id) return rejectPayment(admin, opts.source, "session_mismatch", session.id, m);
  if (session.metadata?.plan_id && session.metadata.plan_id !== m.plan_id) {
    return rejectPayment(admin, opts.source, "plan_mismatch", session.id, m);
  }
  // A discounted checkout charges the payment less the discount it was
  // opened with. The session carries that discount, so a later checkout
  // that changed the milestone's reservation can't make this payment look
  // wrong. The launch offer may only be its own amount; any other discount
  // no more than Evntly's commission on the payment.
  const sessionDiscount = sessionDiscountOf(session, m);
  if (!sessionDiscount) return rejectPayment(admin, opts.source, "amount_mismatch", session.id, m);
  const { cents: discountCents, kind: discountKind, codeId: discountCodeId } = sessionDiscount;
  if (discountCents > 0 && discountKind !== "launch_offer" && discountCents > commissionCapCents(m.amount_cents, plan.commission_bps)) {
    return rejectPayment(admin, opts.source, "amount_mismatch", session.id, m);
  }
  const expectedCents = m.amount_cents - discountCents;
  if (session.mode !== "payment" || session.currency !== CURRENCY || session.amount_total !== expectedCents) {
    return rejectPayment(admin, opts.source, "amount_mismatch", session.id, m);
  }

  if (session.status === "open") return { status: "open", milestoneId: m.id };
  if (session.status === "expired") {
    await handleCheckoutFailed(session, false);
    return { status: "expired", milestoneId: m.id };
  }

  // Completed, but the money hasn't arrived yet (a delayed payment method).
  if (session.payment_status === "unpaid") {
    const { data: claimed } = await admin
      .from("payment_milestones")
      .update({ funding_status: "processing" })
      .eq("id", m.id)
      .eq("checkout_session_id", session.id)
      .in("funding_status", ["unfunded", "failed"])
      .select("id")
      .maybeSingle();
    if (claimed) await logPaymentEvent(admin, m.plan_id, m.id, "system", "payment_processing", { source: opts.source });
    return { status: "processing", milestoneId: m.id };
  }
  if (session.payment_status !== "paid" || !piId) return rejectPayment(admin, opts.source, "not_paid", session.id, m);

  // The session says paid; the PaymentIntent is the source of truth.
  const pi = await stripe.paymentIntents.retrieve(piId, { expand: ["latest_charge"] });
  const chargeId = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id;
  if (pi.status === "processing") return { status: "processing", milestoneId: m.id };
  if (pi.status !== "succeeded" || !chargeId) return rejectPayment(admin, opts.source, "payment_not_succeeded", session.id, m);
  if (pi.amount_received !== expectedCents || pi.currency !== CURRENCY) {
    return rejectPayment(admin, opts.source, "amount_mismatch", session.id, m);
  }
  if (pi.metadata?.milestone_id && pi.metadata.milestone_id !== m.id) {
    return rejectPayment(admin, opts.source, "payment_intent_mismatch", session.id, m);
  }

  const now = new Date().toISOString();
  const { data: claimed } = await admin
    .from("payment_milestones")
    .update({
      funding_status: "funded",
      payment_intent_id: pi.id,
      charge_id: chargeId,
      funded_at: now,
      confirmed_via: opts.source,
      webhook_confirmed_at: opts.source === "webhook" ? now : null,
      last_error: null,
      discount_cents: discountCents,
      discount_kind: discountCents > 0 ? discountKind : null,
      discount_code_id: discountCents > 0 && discountKind === "code" ? discountCodeId : null,
      discount_reserved_until: null,
      ...(isToppedUp(discountKind, discountCents) ? { vendor_topup_status: "owed" } : {}),
    })
    .eq("id", m.id)
    .eq("checkout_session_id", session.id)
    .in("funding_status", PAYABLE)
    .select("id")
    .maybeSingle();
  if (!claimed) {
    // Another path won the race a moment ago.
    if (opts.source === "webhook") {
      await admin.from("payment_milestones").update({ webhook_confirmed_at: now }).eq("id", m.id).is("webhook_confirmed_at", null);
    }
    return { status: "funded", milestoneId: m.id, newly: false };
  }

  await admin.from("payment_plans").update({ status: "active" }).eq("id", plan.id).eq("status", "agreed");
  await logPaymentEvent(admin, plan.id, m.id, "system", "payment_received", {
    amount_cents: expectedCents,
    source: opts.source,
    ...(discountCents > 0 ? { discount_cents: discountCents, discount_kind: discountKind } : {}),
  });
  if (opts.source !== "webhook") {
    console.info(JSON.stringify({ event: "payment_confirmed_without_webhook", source: opts.source, milestone_id: m.id }));
  }

  await notifyParty(admin, plan, "vendor", {
    subject: `Payment received: ${m.name}`,
    heading: "The customer has paid",
    lines: [
      `${formatAud(m.amount_cents)} for "${m.name}" is now held by Evntly.`,
      ...(discountCents > 0
        ? [
            isToppedUp(discountKind, discountCents)
              ? `The customer paid ${formatAud(expectedCents)} with Evntly's ${formatAud(discountCents)} launch offer. Evntly pays that ${formatAud(discountCents)}, not you: your price stays the same.`
              : `The customer paid ${formatAud(expectedCents)} with a ${formatAud(discountCents)} Evntly discount. It comes out of Evntly's commission, not your price: your payout is unchanged.`,
          ]
        : []),
      m.kind === "deposit"
        ? "It's released to you when you confirm the booking."
        : "It's released to you when the customer approves this milestone.",
      `Once released, it usually reaches your bank ${BANK_DAYS_MIN}–${BANK_DAYS_MAX} business days later.`,
    ],
  });
  const receiptUrl = typeof pi.latest_charge === "object" ? pi.latest_charge?.receipt_url : null;
  await notifyParty(admin, plan, "customer", {
    subject: `Payment confirmed: ${m.name}`,
    heading: "Thanks, your payment is confirmed",
    lines: [
      discountCents > 0
        ? discountKind === "launch_offer"
          ? `We've received ${formatAud(expectedCents)} for "${m.name}": ${formatAud(m.amount_cents)} less Evntly's ${formatAud(discountCents)} launch offer.`
          : `We've received ${formatAud(expectedCents)} for "${m.name}": ${formatAud(m.amount_cents)} less ${formatAud(discountCents)} (${discountLabel(discountKind)}).`
        : `We've received ${formatAud(m.amount_cents)} for "${m.name}".`,
      m.kind === "deposit"
        ? "Evntly holds it until your vendor confirms the booking, then releases it to them."
        : "Evntly holds it until you approve this part of the work, then releases it to your vendor. If something goes wrong, report it from your booking before approving.",
      `Payment reference: ${pi.id}`,
      ...(receiptUrl ? [`Your card receipt: ${receiptUrl}`] : []),
    ],
  });
  await releaseMilestone(m.id);
  return { status: "funded", milestoneId: m.id, newly: true };
}

/** A Checkout session was paid (webhook). */
export async function handleCheckoutPaid(session: Stripe.Checkout.Session) {
  return confirmCheckoutSession(session, { source: "webhook" });
}

/** Checkout expired or a delayed payment failed: reopen the milestone for payment. */
export async function handleCheckoutFailed(session: Stripe.Checkout.Session, failed: boolean) {
  const admin = requireAdmin();
  const { data: m } = await admin
    .from("payment_milestones")
    .update({ funding_status: failed ? "failed" : "unfunded", checkout_session_id: null })
    .eq("checkout_session_id", session.id)
    .in("funding_status", ["unfunded", "processing", "failed"])
    .select("id, plan_id, name")
    .maybeSingle();
  if (!m) return;
  if (failed) {
    await logPaymentEvent(admin, m.plan_id, m.id, "system", "payment_failed");
    const { data: plan } = await admin.from("payment_plans").select("*").eq("id", m.plan_id).single();
    if (plan) {
      await notifyParty(admin, plan, "customer", {
        subject: `Payment didn't go through: ${m.name}`,
        heading: "Your payment didn't go through",
        lines: [`The payment for "${m.name}" failed, so you haven't been charged. Open your booking to try again with another card.`],
      });
    }
  }
}

/** A charge was refunded (by an admin action or in the Stripe dashboard). */
export async function handleChargeRefunded(charge: Stripe.Charge) {
  const admin = requireAdmin();
  const { data: m } = await admin
    .from("payment_milestones")
    .select("id, plan_id, refunded_cents, discount_cents, vendor_topup_status")
    .eq("charge_id", charge.id)
    .maybeSingle();
  if (!m) return;
  const full = charge.amount_refunded >= charge.amount;
  if (m.discount_cents > 0 && full && m.vendor_topup_status && m.vendor_topup_status !== topupAfterFullRefund(m.vendor_topup_status)) {
    await admin
      .from("payment_milestones")
      .update({ vendor_topup_status: topupAfterFullRefund(m.vendor_topup_status) })
      .eq("id", m.id)
      .eq("vendor_topup_status", m.vendor_topup_status);
  }
  if (m.discount_cents > 0 && !full && charge.amount_refunded > (m.refunded_cents ?? 0)) {
    // Launch-offer payments are released only unrefunded, so this one is
    // stuck until an admin refunds the rest or pays the vendor by hand.
    await admin
      .from("payment_milestones")
      .update({ last_error: "Launch-offer payment partly refunded in Stripe: refund the rest or settle the vendor by hand." })
      .eq("id", m.id);
    await recordError({
      source: "server",
      message: `Launch-offer milestone ${m.id} was partly refunded outside Evntly; its payout and vendor top-up need checking by hand`,
    });
  }
  // Only the first path to record a refund (this webhook or the admin
  // Refund button) logs it and emails both parties: whichever moves
  // refunded_cents up from the value it read.
  if (charge.amount_refunded <= (m.refunded_cents ?? 0)) {
    // Recorded by the Refund button; make sure its status write landed.
    if (charge.amount_refunded === m.refunded_cents && m.refunded_cents > 0) {
      await admin
        .from("payment_milestones")
        .update(full ? { funding_status: "refunded", work_status: "cancelled" } : { funding_status: "partially_refunded" })
        .eq("id", m.id)
        .eq("funding_status", "funded");
    }
    return;
  }
  const { data: changed } = await admin
    .from("payment_milestones")
    .update(
      full
        ? { funding_status: "refunded", work_status: "cancelled", refunded_cents: charge.amount_refunded }
        : { funding_status: "partially_refunded", refunded_cents: charge.amount_refunded }
    )
    .eq("id", m.id)
    .eq("refunded_cents", m.refunded_cents ?? 0)
    .select("*")
    .maybeSingle();
  if (!changed) return;
  const thisRefund = charge.amount_refunded - (m.refunded_cents ?? 0);
  await logPaymentEvent(admin, m.plan_id, m.id, "system", full ? "refunded" : "partially_refunded", {
    amount_refunded: charge.amount_refunded,
    refund_cents: thisRefund,
  });
  if (changed.payout_status === "paid") {
    // Refunded in the Stripe dashboard after the vendor was paid: Evntly
    // has paid twice until someone reverses the transfer.
    await recordError({
      source: "server",
      message: `Milestone ${m.id} was refunded outside Evntly after its payout; the vendor transfer wasn't reversed`,
    });
  }
  const { data: plan } = await admin.from("payment_plans").select("*").eq("id", m.plan_id).single();
  if (plan) await notifyRefund(admin, plan, changed, thisRefund, full, 0);
}

/** Tells the customer about their refund and the vendor what it means for their payout. */
async function notifyRefund(admin: Admin, plan: Plan, m: Milestone, refundedCents: number, full: boolean, takenBackCents: number) {
  await notifyParty(admin, plan, "customer", {
    subject: `Refund issued: ${m.name}`,
    heading: full ? "Your payment has been refunded" : "Part of your payment has been refunded",
    lines: [
      `${formatAud(refundedCents)} for "${m.name}" has been refunded to your card. It usually arrives in 5–10 business days.`,
    ],
  });
  const taken = takenBackCents > 0;
  await notifyParty(admin, plan, "vendor", {
    subject: taken ? `Payout reversed: ${m.name}` : `Payment refunded: ${m.name}`,
    heading: taken ? "A payout was taken back for a refund" : "A payment was refunded to the customer",
    lines: [
      `Evntly refunded ${formatAud(refundedCents)} of the customer's payment for "${m.name}".`,
      taken
        ? `${formatAud(takenBackCents)} of what was released to you for it has been taken back from your Stripe balance (your share of the refund; Evntly gives back its commission on the rest).`
        : m.payout_status === "paid"
          ? "Your Stripe balance isn't affected."
          : full
            ? "It hadn't been released to you, so your Stripe balance isn't affected."
            : `It hadn't been released to you yet. When it is, you'll receive ${formatAud(stripePayoutCents(m, plan.commission_bps))}, your share of what's left.`,
      "Reply to this email or contact Evntly support if you have questions.",
    ],
  });
}

/**
 * Finds the milestone a dispute is about. Stripe can send the dispute before
 * checkout.session.completed has stored the charge id on the milestone, so
 * fall back to the milestone id put on the PaymentIntent at checkout. Throws
 * (so Stripe retries) if that milestone can't be found; returns null for
 * charges that aren't Evntly milestone payments.
 */
async function milestoneForDispute(admin: Admin, dispute: Stripe.Dispute) {
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge.id;
  const { data: byCharge } = await admin
    .from("payment_milestones")
    .select("id, plan_id, name")
    .eq("charge_id", chargeId)
    .maybeSingle();
  if (byCharge) return byCharge;

  const piId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
  if (!piId) return null;
  const pi = await getStripe()!.paymentIntents.retrieve(piId);
  const milestoneId = pi.metadata?.milestone_id;
  if (!milestoneId) return null;
  const { data: m } = await admin.from("payment_milestones").select("id, plan_id, name").eq("id", milestoneId).maybeSingle();
  if (!m) throw new Error(`Dispute ${dispute.id} is for milestone ${milestoneId}, which wasn't found`);
  return m;
}

/** A card dispute (chargeback): freeze the milestone and alert admins. */
export async function handleChargeDispute(dispute: Stripe.Dispute) {
  const admin = requireAdmin();
  const m = await milestoneForDispute(admin, dispute);
  if (!m) return;
  await admin.from("payment_milestones").update({ work_status: "disputed" }).eq("id", m.id);
  await logPaymentEvent(admin, m.plan_id, m.id, "system", "chargeback_opened", { reason: dispute.reason, dispute_id: dispute.id });
  await recordError({ source: "server", message: `Chargeback opened on milestone ${m.id} (${dispute.reason})` });
}

/** Reconciles a transfer we created (covers a crash between Stripe and our DB write). */
export async function handleTransfer(transfer: Stripe.Transfer) {
  const milestoneId = transfer.metadata?.milestone_id;
  if (!milestoneId) return;
  const admin = requireAdmin();
  const { data: m } = await admin
    .from("payment_milestones")
    .select("id, plan_id, payout_status, transfer_id, reversed_cents")
    .eq("id", milestoneId)
    .maybeSingle();
  if (!m) return;
  if (transfer.reversed) {
    // Evntly's Refund button marks this itself before refunding; a change
    // here means the transfer was reversed in the Stripe dashboard.
    const { data: changed } = await admin
      .from("payment_milestones")
      .update({ payout_status: "reversed" })
      .eq("id", m.id)
      .neq("payout_status", "reversed")
      .select("*")
      .maybeSingle();
    if (!changed) return;
    await logPaymentEvent(admin, m.plan_id, m.id, "system", "payout_reversed", { transfer_id: transfer.id });
    const { data: plan } = await admin.from("payment_plans").select("*").eq("id", m.plan_id).single();
    if (plan) {
      await notifyParty(admin, plan, "vendor", {
        subject: `Payout reversed: ${changed.name}`,
        heading: "A payout was taken back",
        lines: [
          `The ${formatAud(transfer.amount)} released to you for "${changed.name}" has been taken back from your Stripe balance.`,
          "Evntly support will be in touch. Reply to this email if you have questions.",
        ],
      });
    }
  } else if (transfer.amount_reversed > (m.reversed_cents ?? 0)) {
    // More of the payout was taken back than Evntly's refunds account for
    // (someone used the Stripe dashboard): flag it for a person to reconcile.
    await logPaymentEvent(admin, m.plan_id, m.id, "system", "payout_partially_reversed", {
      transfer_id: transfer.id,
      amount_reversed: transfer.amount_reversed,
    });
    await recordError({ source: "server", message: `Transfer ${transfer.id} for milestone ${m.id} was partly reversed outside Evntly` });
  } else if (m.payout_status === "processing" && !m.transfer_id) {
    await admin
      .from("payment_milestones")
      .update({ payout_status: "paid", transfer_id: transfer.id, payout_cents: transfer.amount, paid_out_at: new Date().toISOString() })
      .eq("id", m.id);
    await logPaymentEvent(admin, m.plan_id, m.id, "system", "payout_reconciled", { transfer_id: transfer.id });
  }
}

/** Routes a verified Stripe event to its handler. Unknown types are ignored. */
export async function dispatchStripeEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckoutPaid(event.data.object);
    case "checkout.session.expired":
      return handleCheckoutFailed(event.data.object, false);
    case "checkout.session.async_payment_failed":
      return handleCheckoutFailed(event.data.object, true);
    case "charge.refunded":
      return handleChargeRefunded(event.data.object);
    case "charge.dispute.created":
      return handleChargeDispute(event.data.object);
    case "transfer.created":
    case "transfer.reversed":
      return handleTransfer(event.data.object);
    case "account.updated":
      return syncConnectedAccount(event.data.object);
    default:
      return;
  }
}

// ── Reconciliation and webhook health ───────────────────────────────────

/**
 * Finds payments Stripe completed that Evntly hasn't recorded (the browser
 * closed and the webhook didn't arrive) and records them, then flags any
 * payment that was recorded without its webhook ever arriving. Called by the
 * payments-reconcile cron every few minutes.
 */
export async function reconcilePendingPayments(limit = 25) {
  const admin = requireAdmin();
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: pending } = await admin
    .from("payment_milestones")
    .select("id, checkout_session_id")
    .not("checkout_session_id", "is", null)
    .in("funding_status", ["unfunded", "processing"])
    .gte("updated_at", since)
    .order("updated_at", { ascending: true })
    .limit(limit);

  const results: Record<string, number> = {};
  for (const m of pending ?? []) {
    try {
      const res = await confirmCheckoutSession(m.checkout_session_id!, { source: "reconcile" });
      const key = res.status === "funded" && res.newly ? "recovered" : res.status;
      results[key] = (results[key] ?? 0) + 1;
    } catch (err) {
      results.error = (results.error ?? 0) + 1;
      await recordError({ source: "server", message: `Payment reconcile failed for milestone ${m.id}: ${String(err)}`, route: "payments/reconcile" });
    }
  }

  await recoverInterruptedPayouts(admin, since, results);

  // Recorded by the browser or this sweep, and Stripe's webhook still hasn't
  // arrived 15 minutes later: deliveries are failing, not just quiet.
  const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: missed } = await admin
    .from("payment_milestones")
    .select("id")
    .in("confirmed_via", ["browser", "reconcile"])
    .is("webhook_confirmed_at", null)
    .lte("funded_at", cutoff)
    .gte("funded_at", since)
    .limit(20);
  if (missed?.length) {
    await recordError({
      source: "server",
      message: `Stripe webhook missing for ${missed.length} confirmed payment(s): check the live endpoint and its signing secret`,
      route: "payments/webhook-health",
    });
  }
  results.webhook_missing = missed?.length ?? 0;
  return results;
}

/**
 * Finishes payouts a crash interrupted. A payment recorded as paid whose
 * release was already due (approved, or a deposit on a confirmed booking)
 * but never started is released now; claim_milestone_payout still decides
 * whether it may be. A payout stuck in "processing" with no transfer is
 * checked against Stripe: if the transfer exists it's recorded, otherwise
 * the payout is marked failed so an admin can retry it. This only finishes
 * releases that were already authorised; it never releases unapproved work.
 */
async function recoverInterruptedPayouts(admin: Admin, since: string, results: Record<string, number>) {
  const stripe = getStripe();
  if (!stripe) return;
  const stale = new Date(Date.now() - 15 * 60 * 1000).toISOString();

  const { data: unstarted } = await admin
    .from("payment_milestones")
    .select("id, kind, plan_id")
    .in("funding_status", ["funded", "partially_refunded"])
    .eq("payout_status", "not_started")
    .not("charge_id", "is", null)
    .or("work_status.eq.approved,kind.eq.deposit")
    .lte("updated_at", stale)
    .gte("updated_at", since)
    .limit(200);
  // A deposit is due only once its booking is confirmed; most waiting ones aren't.
  const depositPlans = [...new Set((unstarted ?? []).filter((m) => m.kind === "deposit").map((m) => m.plan_id))];
  const confirmedPlans = new Set<string>();
  if (depositPlans.length) {
    const { data: plans } = await admin.from("payment_plans").select("id, booking_id").in("id", depositPlans);
    const { data: bookings } = await admin
      .from("bookings")
      .select("id")
      .in("id", (plans ?? []).map((p) => p.booking_id))
      .in("status", ["confirmed", "completed"]);
    const ok = new Set((bookings ?? []).map((b) => b.id));
    for (const p of plans ?? []) if (ok.has(p.booking_id)) confirmedPlans.add(p.id);
  }
  const due = (unstarted ?? []).filter((m) => m.kind !== "deposit" || confirmedPlans.has(m.plan_id)).slice(0, 25);
  for (const m of due) {
    const res = await releaseMilestone(m.id).catch((err) => ({ released: false, error: String(err) }));
    if (res.released) results.payout_recovered = (results.payout_recovered ?? 0) + 1;
  }

  const { data: stuck } = await admin
    .from("payment_milestones")
    .select("id, plan_id, updated_at")
    .eq("payout_status", "processing")
    .is("transfer_id", null)
    .lte("updated_at", stale)
    .limit(25);
  for (const m of stuck ?? []) {
    try {
      const { data: plan } = await admin.from("payment_plans").select("transfer_group").eq("id", m.plan_id).single();
      const transfers = plan ? await stripe.transfers.list({ transfer_group: plan.transfer_group, limit: 100 }) : null;
      const sent = transfers?.data.find((t) => t.metadata?.milestone_id === m.id);
      if (sent) {
        await handleTransfer(sent);
        results.payout_reconciled = (results.payout_reconciled ?? 0) + 1;
        continue;
      }
      const { data: failed } = await admin
        .from("payment_milestones")
        .update({ payout_status: "failed", last_error: "The payout was interrupted before reaching Stripe. Retry it." })
        .eq("id", m.id)
        .eq("payout_status", "processing")
        .eq("updated_at", m.updated_at)
        .select("id")
        .maybeSingle();
      if (failed) {
        await logPaymentEvent(admin, m.plan_id, m.id, "system", "payout_failed", { error: "interrupted" });
        await recordError({ source: "server", message: `Payout for milestone ${m.id} was interrupted; marked failed for retry` });
        results.payout_interrupted = (results.payout_interrupted ?? 0) + 1;
      }
    } catch (err) {
      results.error = (results.error ?? 0) + 1;
      await recordError({ source: "server", message: `Payout recovery failed for milestone ${m.id}: ${String(err)}`, route: "payments/reconcile" });
    }
  }
}

export type WebhookHealth = {
  status: "healthy" | "idle" | "degraded" | "failing";
  summary: string;
  lastEventAt: string | null;
  lastRejectionAt: string | null;
  lastRejectionReason: string | null;
  rejections24h: number;
  processingErrors24h: number;
  missingWebhooks: number;
  checkoutsStarted7d: number;
};

/**
 * Tells "nobody has paid recently" (idle) apart from "Stripe is sending and
 * we're refusing it" (failing) and "some events errored" (degraded).
 */
export async function getWebhookHealth(): Promise<WebhookHealth> {
  const admin = requireAdmin();
  const day = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const week = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const quarterHour = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const [lastEvent, lastRejection, rejections, errors, missing, started] = await Promise.all([
    admin.from("stripe_webhook_events").select("received_at").not("processed_at", "is", null).order("received_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("stripe_webhook_rejections").select("received_at, reason").order("received_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("stripe_webhook_rejections").select("id", { count: "exact", head: true }).gte("received_at", day),
    admin.from("stripe_webhook_events").select("event_id", { count: "exact", head: true }).not("error", "is", null).gte("received_at", day),
    admin
      .from("payment_milestones")
      .select("id", { count: "exact", head: true })
      .in("confirmed_via", ["browser", "reconcile"])
      .is("webhook_confirmed_at", null)
      .lte("funded_at", quarterHour)
      .gte("funded_at", week),
    admin.from("payment_events").select("id", { count: "exact", head: true }).eq("event", "checkout_started").gte("created_at", week),
  ]);

  const lastEventAt = lastEvent.data?.received_at ?? null;
  const lastRejectionAt = lastRejection.data?.received_at ?? null;
  const h: WebhookHealth = {
    status: "healthy",
    summary: "",
    lastEventAt,
    lastRejectionAt,
    lastRejectionReason: lastRejection.data?.reason ?? null,
    rejections24h: rejections.count ?? 0,
    processingErrors24h: errors.count ?? 0,
    missingWebhooks: missing.count ?? 0,
    checkoutsStarted7d: started.count ?? 0,
  };
  const rejectedSinceLastGood = !!lastRejectionAt && (!lastEventAt || lastRejectionAt > lastEventAt);
  if (h.missingWebhooks > 0 || (h.rejections24h > 0 && rejectedSinceLastGood)) {
    h.status = "failing";
    h.summary = h.missingWebhooks
      ? `${h.missingWebhooks} payment(s) were recorded without Stripe's webhook. Check the live endpoint and its signing secret.`
      : `Stripe's last ${h.rejections24h === 1 ? "delivery was" : "deliveries were"} refused (${h.lastRejectionReason}). Check the signing secrets.`;
  } else if (h.rejections24h > 0 || h.processingErrors24h > 0) {
    h.status = "degraded";
    h.summary = `In the last 24 hours: ${h.rejections24h} refused and ${h.processingErrors24h} failed webhook deliveries. Newer ones are getting through.`;
  } else if (!lastEventAt || lastEventAt < week) {
    h.status = "idle";
    h.summary = h.checkoutsStarted7d
      ? "No Stripe webhooks in 7 days, though customers opened the payment form. Payments are recorded on return; check the endpoint."
      : "No Stripe webhooks in 7 days. That's expected while nobody is paying.";
    if (h.checkoutsStarted7d) h.status = "degraded";
  } else {
    h.summary = "Stripe webhooks are arriving and being processed.";
  }
  return h;
}

// ── Reconciliation with Stripe ──────────────────────────────────────────

export type PaymentMismatch = {
  milestoneId: string;
  bookingId: string | null;
  name: string;
  issue: string;
  evntly: string;
  stripe: string;
};

const PAID_STATES = ["funded", "partially_refunded", "refunded"];

/**
 * Compares each recent payment's Evntly record with Stripe: was it paid,
 * how much was refunded, is it disputed, and does the vendor transfer match
 * what Evntly thinks it sent and took back. Read-only; nothing is changed.
 * Run by an admin from the payments page.
 */
export async function reconcileWithStripe(limit = 100): Promise<{ checked: number; mismatches: PaymentMismatch[] }> {
  const admin = requireAdmin();
  const stripe = getStripe();
  if (!stripe) throw new Error("Stripe isn't connected.");
  const since = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();
  const { data: rows } = await admin
    .from("payment_milestones")
    .select("*")
    .not("payment_intent_id", "is", null)
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(limit);
  const milestones = rows ?? [];
  const planIds = [...new Set(milestones.map((m) => m.plan_id))];
  const { data: plans } = planIds.length
    ? await admin.from("payment_plans").select("id, booking_id").in("id", planIds)
    : { data: [] as { id: string; booking_id: string }[] };
  const bookingOf = new Map((plans ?? []).map((p) => [p.id, p.booking_id]));

  const mismatches: PaymentMismatch[] = [];
  const check = async (m: Milestone) => {
    const add = (issue: string, evntly: string, stripeSays: string) =>
      mismatches.push({ milestoneId: m.id, bookingId: bookingOf.get(m.plan_id) ?? null, name: m.name, issue, evntly, stripe: stripeSays });
    try {
      const pi = await stripe.paymentIntents.retrieve(m.payment_intent_id!, { expand: ["latest_charge"] });
      const charge = typeof pi.latest_charge === "object" ? pi.latest_charge : null;
      const paidInStripe = pi.status === "succeeded";
      const paidHere = PAID_STATES.includes(m.funding_status);
      if (paidInStripe && !paidHere) add("Paid in Stripe but not recorded as paid", m.funding_status, pi.status);
      if (!paidInStripe && paidHere) add("Recorded as paid but Stripe disagrees", m.funding_status, pi.status);
      if (charge) {
        if (charge.amount_refunded !== (m.refunded_cents ?? 0)) {
          add("Refunded amounts differ", formatAud(m.refunded_cents ?? 0), formatAud(charge.amount_refunded));
        }
        if (charge.disputed && m.work_status !== "disputed") add("Disputed with the bank but not marked disputed", m.work_status, "disputed");
      }
      if (m.payout_status === "paid" && !m.transfer_id) add("Marked paid out with no transfer", "paid", "no transfer recorded");
      if (m.transfer_id) {
        const t = await stripe.transfers.retrieve(m.transfer_id);
        if (m.payout_cents != null && t.amount !== m.payout_cents) add("Payout amount differs", formatAud(m.payout_cents), formatAud(t.amount));
        if (t.amount_reversed !== (m.reversed_cents ?? 0)) {
          add("Amount taken back from the vendor differs", formatAud(m.reversed_cents ?? 0), formatAud(t.amount_reversed));
        }
      }
    } catch (err) {
      add("Couldn't check with Stripe", m.funding_status, err instanceof Error ? err.message.slice(0, 200) : "error");
    }
  };
  // A few at a time, to stay well inside Stripe's rate limits.
  for (let i = 0; i < milestones.length; i += 5) await Promise.all(milestones.slice(i, i + 5).map(check));
  return { checked: milestones.length, mismatches };
}

// ── Admin money movements ────────────────────────────────────────────────

/**
 * Refunds all or part of a payment to the customer. If the vendor has
 * already been paid, their share of the refund is taken back from their
 * payout first; Evntly gives back its commission on the refunded part.
 *
 * Each step reports honestly: if taking the payout back fails, nothing is
 * refunded; if it works but the refund fails, the admin is told exactly
 * that and a retry won't take it back twice. Each attempt gets its own
 * idempotency key (Stripe replays a key's first error for 24 hours), which
 * is safe because Stripe won't refund or reverse more than was paid.
 */
export async function refundMilestone(
  milestoneId: string,
  reason: string,
  opts: { amountCents?: number; actorUserId?: string | null } = {}
): Promise<{ error?: string; refundedCents?: number }> {
  const admin = requireAdmin();
  const stripe = getStripe();
  if (!stripe) return { error: "Stripe isn't connected." };
  const { data: m } = await admin.from("payment_milestones").select("*").eq("id", milestoneId).maybeSingle();
  if (!m?.payment_intent_id || !["funded", "partially_refunded"].includes(m.funding_status)) {
    return { error: "Only paid payments can be refunded." };
  }
  if (m.payout_status === "processing") return { error: "A payout is in progress — try again in a minute." };
  const { data: plan } = await admin.from("payment_plans").select("*").eq("id", m.plan_id).single();
  if (!plan) return { error: "Payment plan not found." };

  const alreadyRefunded = m.refunded_cents ?? 0;
  const paidCents = chargedCents(m);
  const left = paidCents - alreadyRefunded;
  const refundCents = opts.amountCents ?? left;
  if (!Number.isInteger(refundCents) || refundCents <= 0 || refundCents > left) {
    return { error: `You can refund up to ${formatAud(left)} of this payment.` };
  }
  // A launch-offer payment's Stripe payout and the vendor's bank top-up are
  // only worked out for "nothing refunded" or "all refunded".
  if (m.discount_cents > 0 && refundCents !== left) {
    return { error: `This payment had the launch offer, so it can only be refunded in full (${formatAud(left)}).` };
  }
  const actor = opts.actorUserId ?? null;
  const paidOut = (m.payout_status === "paid" || m.payout_status === "reversed") && !!m.transfer_id;
  const split = planRefund({
    amountCents: paidCents,
    commissionBps: plan.commission_bps,
    refundedCents: alreadyRefunded,
    refundCents,
    transferredCents: paidOut ? m.payout_cents : null,
    reversedCents: m.reversed_cents ?? 0,
  });
  const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

  // Claim this refund before any money moves: of two refunds started at the
  // same moment (two admins, a double click), only one gets past here. The
  // charge.refunded webhook then sees the amount already recorded.
  const after = alreadyRefunded + refundCents;
  const { data: claim } = await admin
    .from("payment_milestones")
    .update({ refunded_cents: after })
    .eq("id", m.id)
    .eq("refunded_cents", alreadyRefunded)
    .eq("reversed_cents", m.reversed_cents ?? 0)
    .in("funding_status", ["funded", "partially_refunded"])
    .neq("payout_status", "processing")
    .select("id")
    .maybeSingle();
  if (!claim) return { error: "This payment changed a moment ago (another refund or payout). Reload the page and try again." };
  const releaseClaim = () =>
    admin.from("payment_milestones").update({ refunded_cents: alreadyRefunded }).eq("id", m.id).eq("refunded_cents", after);

  let reversedCents = m.reversed_cents ?? 0;
  if (paidOut && split.reverseCents > 0) {
    try {
      await stripe.transfers.createReversal(
        m.transfer_id!,
        { amount: split.reverseCents, metadata: { milestone_id: m.id } },
        { idempotencyKey: `reverse-${m.id}-${crypto.randomUUID()}` }
      );
      reversedCents += split.reverseCents;
    } catch (err) {
      // An earlier attempt may have taken it back before our write failed.
      const transfer = await stripe.transfers.retrieve(m.transfer_id!).catch(() => null);
      if (!transfer || transfer.amount_reversed < reversedCents + split.reverseCents) {
        const message = errorText(err);
        await logPaymentEvent(admin, m.plan_id, m.id, "admin", "reversal_failed", { error: message, reverse_cents: split.reverseCents }, actor);
        await recordError({ source: "server", message: `Payout reversal failed for milestone ${m.id}: ${message}` });
        await releaseClaim();
        return {
          error:
            `The vendor's payout couldn't be taken back, so nothing was refunded. Stripe said: ${message} ` +
            "This usually means the vendor's Stripe balance is too low. Contact the vendor, or refund from Evntly's own balance in the Stripe dashboard.",
        };
      }
      reversedCents = transfer.amount_reversed;
    }
    const fullyBack = reversedCents >= (m.payout_cents ?? 0);
    await admin
      .from("payment_milestones")
      .update({ reversed_cents: reversedCents, ...(fullyBack ? { payout_status: "reversed" } : {}) })
      .eq("id", m.id);
    await logPaymentEvent(admin, m.plan_id, m.id, "admin", "payout_reversed", { transfer_id: m.transfer_id, reversed_cents: split.reverseCents }, actor);
  }

  let refund: Stripe.Refund;
  try {
    refund = await stripe.refunds.create(
      { payment_intent: m.payment_intent_id, amount: refundCents, reason: "requested_by_customer", metadata: { milestone_id: m.id } },
      { idempotencyKey: `refund-${m.id}-${crypto.randomUUID()}` }
    );
  } catch (err) {
    const message = errorText(err);
    await logPaymentEvent(admin, m.plan_id, m.id, "admin", "refund_failed", { error: message, refund_cents: refundCents }, actor);
    await recordError({ source: "server", message: `Refund failed for milestone ${m.id}: ${message}` });
    await releaseClaim();
    return {
      error:
        reversedCents > (m.reversed_cents ?? 0)
          ? `The vendor's payout was taken back, but the refund to the customer failed: ${message} Press Refund again to retry; the payout won't be taken back twice.`
          : `The refund failed: ${message}`,
    };
  }

  // The money has moved. From here on nothing may report the refund as
  // failed: bookkeeping problems are logged, and the charge.refunded webhook
  // reconciles the row if this write didn't land.
  try {
    const { data: changed } = await admin
      .from("payment_milestones")
      .update(
        split.full
          ? {
              funding_status: "refunded",
              refund_id: refund.id,
              work_status: "cancelled",
              ...(m.discount_cents > 0 ? { vendor_topup_status: topupAfterFullRefund(m.vendor_topup_status) } : {}),
            }
          : { funding_status: "partially_refunded", refund_id: refund.id }
      )
      .eq("id", m.id)
      .select("*")
      .maybeSingle();
    await logPaymentEvent(
      admin,
      m.plan_id,
      m.id,
      "admin",
      split.full ? "refunded" : "partially_refunded",
      {
        reason: reason.slice(0, 500),
        refund_id: refund.id,
        refund_cents: refundCents,
        vendor_share_cents: split.vendorCents,
        commission_returned_cents: split.commissionCents,
        reversed_cents: reversedCents - (m.reversed_cents ?? 0),
      },
      actor
    );
    // This refund was claimed above, so the webhook won't email about it: the emails are ours.
    if (changed) await notifyRefund(admin, plan, changed, refundCents, split.full, reversedCents - (m.reversed_cents ?? 0));
  } catch (err) {
    await recordError({ source: "server", message: `Post-refund bookkeeping failed for ${m.id}: ${String(err)}` });
  }
  return { refundedCents: refundCents };
}

// ── Notifications ───────────────────────────────────────────────────────

export async function notifyParty(
  admin: Admin,
  plan: Plan,
  who: "vendor" | "customer",
  message: { subject: string; heading: string; lines: string[] }
) {
  const userId = who === "vendor" ? plan.vendor_user_id : plan.customer_user_id;
  const { data } = await admin.auth.admin.getUserById(userId);
  notify({ category: "bookings", to: data.user?.email, ...message, cta: { label: "View booking", path: `/bookings/${plan.booking_id}` } });
}
