import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";
import {
  commissionCents,
  formatAud,
  formatAudDollars,
  parseDollarsToCents,
  planPayoutCents,
  planRefund,
  suggestSplit,
  vendorPayoutAfterRefunds,
  vendorPayoutCents,
  vendorRefundShare,
} from "@/lib/payments/money";
import { adminCanRefund, milestoneStage } from "@/lib/payments/status";

// ── Real Stripe client, fake network ────────────────────────────────────
type Call = { method: string; path: string; body: URLSearchParams; headers: Record<string, string> };
let stripeCalls: Call[] = [];
let stripeRoutes: Record<string, (body: URLSearchParams) => { status?: number; json: unknown }> = {};

const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input.toString());
  const method = init?.method ?? "GET";
  const body = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => (headers[k.toLowerCase()] = v));
  stripeCalls.push({ method, path: url.pathname, body, headers });
  const route = stripeRoutes[`${method} ${url.pathname}`];
  const res = route ? route(body) : { status: 404, json: { error: { message: "no route", type: "invalid_request_error" } } };
  return new Response(JSON.stringify(res.json), {
    status: res.status ?? 200,
    headers: { "content-type": "application/json", "request-id": "req_test" },
  });
}) as typeof fetch;

const stripe = new Stripe("sk_test_fake", { httpClient: Stripe.createFetchHttpClient(fakeFetch), maxNetworkRetries: 0 });
process.env.STRIPE_SECRET_KEY = "sk_test_fake";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_test_fake";

// ── Supabase + side effects ─────────────────────────────────────────────
let current: ReturnType<typeof fakeSupabase>;
const notify = vi.fn();
const recordError = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => current.client }));
vi.mock("@/lib/email", () => ({ notify: (n: unknown) => notify(n), formatEventDate: (d: string) => d }));
vi.mock("@/lib/error-report", () => ({ recordError: (r: unknown) => recordError(r) }));

const { setStripeForTesting } = await import("@/lib/payments/stripe");
setStripeForTesting(stripe);
const {
  releaseMilestone,
  createMilestoneCheckout,
  refundMilestone,
  removeStripeCustomerData,
  ensureConnectedAccount,
  confirmCheckoutSession,
  reconcilePendingPayments,
  getWebhookHealth,
  handleChargeRefunded,
  handleTransfer,
  syncConnectedAccount,
  reconcileWithStripe,
} = await import("@/lib/payments/server");
const { POST } = await import("@/app/api/stripe/webhook/route");

function db(results: Parameters<typeof fakeSupabase>[0]["results"]) {
  current = fakeSupabase({ results });
  (current.client.auth as unknown as Record<string, unknown>).admin = {
    getUserById: async () => ({ data: { user: { email: "party@example.com" } } }),
  };
}

const plan = {
  id: "plan-1",
  booking_id: "b-1",
  vendor_user_id: "vendor-1",
  customer_user_id: "cust-1",
  status: "active",
  commission_bps: 700,
  transfer_group: "plan_abc",
  total_cents: 100000,
};
const milestone = {
  id: "11111111-1111-4111-8111-111111111111",
  plan_id: "plan-1",
  kind: "milestone",
  name: "Event night",
  amount_cents: 35000,
  charge_id: "ch_1",
  checkout_session_id: "cs_1",
  funding_status: "unfunded",
  work_status: "approved",
  payout_status: "processing",
  updated_at: "2026-10-21T00:00:00Z",
};

// A completed, paid Checkout Session for `milestone` (cs_1 / pi_1).
function session(overrides: object = {}) {
  return {
    id: "cs_1",
    object: "checkout.session",
    status: "complete",
    mode: "payment",
    payment_status: "paid",
    amount_total: 35000,
    currency: "aud",
    payment_intent: "pi_1",
    metadata: { milestone_id: milestone.id, plan_id: "plan-1" },
    ...overrides,
  };
}
function paidIntent(overrides: object = {}) {
  stripeRoutes["GET /v1/payment_intents/pi_1"] = () => ({
    json: {
      id: "pi_1",
      object: "payment_intent",
      status: "succeeded",
      amount_received: 35000,
      currency: "aud",
      latest_charge: "ch_real",
      metadata: { milestone_id: milestone.id },
      ...overrides,
    },
  });
}
const funded = () =>
  current.writes.some(
    (w) => w.table === "payment_milestones" && (w.payload as { funding_status?: string })?.funding_status === "funded"
  );

beforeEach(() => {
  stripeCalls = [];
  stripeRoutes = {};
  notify.mockClear();
  recordError.mockClear();
});

describe("money", () => {
  it("takes 7% to the cent and gives the vendor the rest", () => {
    expect(commissionCents(100000, 700)).toBe(7000);
    expect(vendorPayoutCents(100000, 700)).toBe(93000);
    expect(commissionCents(33333, 700)).toBe(2333);
    expect(vendorPayoutCents(33333, 700) + commissionCents(33333, 700)).toBe(33333);
  });
  it("totals a plan's payout per payment, as the transfers are made", () => {
    // $375 + 2 × $562.50 at 7%: each payment rounds on its own, so the
    // vendor gets $1,394.99 in total, not 93% of $1,500.
    expect(planPayoutCents([37500, 56250, 56250], 700)).toBe(139499);
    expect(planPayoutCents([37500, 56250, 56250], 700)).toBe(
      vendorPayoutCents(37500, 700) + 2 * vendorPayoutCents(56250, 700)
    );
    expect(planPayoutCents([150000], 700)).toBe(vendorPayoutCents(150000, 700));
    expect(planPayoutCents([], 700)).toBe(0);
  });
  it("rejects nonsense", () => {
    expect(() => commissionCents(-1, 700)).toThrow();
    expect(() => commissionCents(10.5, 700)).toThrow();
    expect(() => commissionCents(100, 9000)).toThrow();
  });
  it("formats dollar amounts the Australian way", () => {
    expect(formatAudDollars(1000)).toBe("$1,000");
    expect(formatAudDollars("1500.00")).toBe("$1,500");
    expect(formatAudDollars(1234.5)).toBe("$1,234.50");
    expect(formatAudDollars(140)).toBe("$140");
    expect(formatAudDollars(null)).toBe("");
    expect(formatAudDollars("not a number")).toBe("");
  });

  it("parses dollars safely", () => {
    expect(parseDollarsToCents("$1,234.50")).toBe(123450);
    expect(parseDollarsToCents("10")).toBe(1000);
    expect(parseDollarsToCents("1.234")).toBeNull();
    expect(parseDollarsToCents("-5")).toBeNull();
    expect(parseDollarsToCents("0")).toBeNull();
    expect(parseDollarsToCents("abc")).toBeNull();
  });
  it("splits a total exactly", () => {
    const s = suggestSplit(100001, 25, 3);
    expect(s.deposit + s.milestones.reduce((a, b) => a + b, 0)).toBe(100001);
    expect(formatAud(250000)).toBe("$2,500");
    expect(formatAud(12345)).toBe("$123.45");
  });
});

describe("adminCanRefund", () => {
  it("offers a refund for any paid payment, including one already released to the vendor", () => {
    expect(adminCanRefund({ funding_status: "funded", payout_status: "not_started" })).toBe(true);
    expect(adminCanRefund({ funding_status: "funded", payout_status: "paid" })).toBe(true);
    expect(adminCanRefund({ funding_status: "funded", payout_status: "failed" })).toBe(true);
  });

  it("doesn't offer one mid-payout, unpaid or already refunded", () => {
    expect(adminCanRefund({ funding_status: "funded", payout_status: "processing" })).toBe(false);
    expect(adminCanRefund({ funding_status: "unfunded", payout_status: "not_started" })).toBe(false);
    expect(adminCanRefund({ funding_status: "refunded", payout_status: "reversed" })).toBe(false);
  });
});

describe("milestone stages", () => {
  const base = { kind: "milestone", work_status: "pending", funding_status: "unfunded", payout_status: "not_started" };
  it("follows the agreed workflow", () => {
    expect(milestoneStage(base).label).toBe("Pending");
    expect(milestoneStage({ ...base, work_status: "in_progress" }).label).toBe("In progress");
    expect(milestoneStage({ ...base, work_status: "submitted" }, "vendor").label).toBe("Submitted");
    expect(milestoneStage({ ...base, work_status: "submitted" }, "customer").label).toBe("Customer review");
    expect(milestoneStage({ ...base, work_status: "approved", funding_status: "funded" }).label).toBe("Approved");
    expect(milestoneStage({ ...base, work_status: "approved", funding_status: "funded", payout_status: "processing" }).label).toBe(
      "Payment processing"
    );
    expect(milestoneStage({ ...base, work_status: "approved", funding_status: "funded", payout_status: "paid" }).label).toBe("Paid");
  });
  it("shows exception states", () => {
    expect(milestoneStage({ ...base, work_status: "rejected" }).label).toBe("Rejected");
    expect(milestoneStage({ ...base, work_status: "disputed", funding_status: "funded" }).label).toBe("Disputed");
    expect(milestoneStage({ ...base, funding_status: "failed" }).label).toBe("Payment failed");
    expect(milestoneStage({ ...base, work_status: "cancelled" }).label).toBe("Cancelled");
  });
  it("never calls an unpaid milestone held", () => {
    expect(milestoneStage({ ...base, work_status: "approved" }).detail).toMatch(/waiting for the customer's payment/);
    expect(milestoneStage(base).detail).not.toMatch(/held/i);
  });
});

describe("releaseMilestone", () => {
  it("does nothing unless the database claims the milestone", async () => {
    db({ "rpc:claim_milestone_payout": { data: [] } });
    expect(await releaseMilestone(milestone.id)).toEqual({ released: false });
    expect(stripeCalls).toHaveLength(0);
  });

  it("transfers the vendor's share from the original charge, once", async () => {
    db({
      "rpc:claim_milestone_payout": { data: [milestone] },
      payment_plans: { data: plan },
      stripe_accounts: { data: { account_id: "acct_vendor" } },
      payment_milestones: { data: [] },
    });
    stripeRoutes["POST /v1/transfers"] = (b) => ({ json: { id: "tr_1", object: "transfer", amount: Number(b.get("amount")) } });

    expect(await releaseMilestone(milestone.id)).toEqual({ released: true });
    const call = stripeCalls.find((c) => c.path === "/v1/transfers")!;
    expect(call.body.get("amount")).toBe("32550"); // 35000 - 7%
    expect(call.body.get("currency")).toBe("aud");
    expect(call.body.get("destination")).toBe("acct_vendor");
    expect(call.body.get("source_transaction")).toBe("ch_1");
    expect(call.body.get("transfer_group")).toBe("plan_abc");
    expect(call.headers["idempotency-key"]).toBe(`payout-${milestone.id}-${milestone.updated_at}`);
    expect(current.writes).toContainEqual(
      expect.objectContaining({ table: "payment_milestones", op: "update", payload: expect.objectContaining({ payout_status: "paid", transfer_id: "tr_1" }) })
    );
  });

  it("never marks a sent payout as failed if bookkeeping breaks afterwards", async () => {
    db({
      "rpc:claim_milestone_payout": { data: [milestone] },
      payment_plans: { data: plan },
      stripe_accounts: { data: { account_id: "acct_vendor" } },
      payment_milestones: { data: [] },
    });
    stripeRoutes["POST /v1/transfers"] = (b) => ({ json: { id: "tr_2", object: "transfer", amount: Number(b.get("amount")) } });
    notify.mockImplementationOnce(() => {
      throw new Error("email provider down");
    });
    expect(await releaseMilestone(milestone.id)).toEqual({ released: true });
    const statuses = current.writes
      .filter((w) => w.table === "payment_milestones")
      .map((w) => (w.payload as { payout_status?: string }).payout_status);
    expect(statuses).toContain("paid");
    expect(statuses).not.toContain("failed");
  });

  it("marks the payout failed (and alerts) when Stripe refuses", async () => {
    db({
      "rpc:claim_milestone_payout": { data: [milestone] },
      payment_plans: { data: plan },
      stripe_accounts: { data: { account_id: "acct_vendor" } },
    });
    stripeRoutes["POST /v1/transfers"] = () => ({
      status: 400,
      json: { error: { type: "invalid_request_error", message: "Insufficient funds" } },
    });
    const res = await releaseMilestone(milestone.id);
    expect(res.released).toBe(false);
    expect(current.writes).toContainEqual(
      expect.objectContaining({ table: "payment_milestones", payload: expect.objectContaining({ payout_status: "failed" }) })
    );
    expect(recordError).toHaveBeenCalled();
  });
});

describe("createMilestoneCheckout", () => {
  const settings = { data: [{ key: "payments_enabled", value: "true" }] };

  it("refuses anyone but the plan's customer", async () => {
    db({ app_settings: settings, payment_milestones: { data: { ...milestone, funding_status: "unfunded" } }, payment_plans: { data: plan } });
    expect(await createMilestoneCheckout(milestone.id, "someone-else")).toEqual({
      error: "Payment not found.",
    });
    expect(stripeCalls).toHaveLength(0);
  });

  it("won't take money until the vendor can be paid", async () => {
    db({
      app_settings: settings,
      payment_milestones: { data: { ...milestone, kind: "deposit", funding_status: "unfunded" } },
      payment_plans: { data: plan },
      stripe_accounts: { data: { transfers_active: false } },
    });
    const res = await createMilestoneCheckout(milestone.id, "cust-1");
    expect(res.error).toMatch(/setting up payouts/);
    expect(stripeCalls).toHaveLength(0);
  });

  it("is off while payments are switched off", async () => {
    db({ app_settings: { data: [{ key: "payments_enabled", value: "false" }] } });
    expect((await createMilestoneCheckout(milestone.id, "cust-1")).error).toMatch(/switched on/);
  });

  // In-app payment: Evntly's sheet around Stripe's Payment Element (Checkout
  // Elements), tied to the customer so saved cards show up.
  const payable = (overrides: object = {}) => ({
    app_settings: settings,
    payment_milestones: { data: { ...milestone, kind: "deposit", funding_status: "unfunded", checkout_session_id: null, ...overrides } },
    payment_plans: { data: plan },
    stripe_accounts: { data: { transfers_active: true } },
    bookings: { data: { id: "b-1", provider_name: "Lens & Light", event_date: "2027-07-10" } },
  });
  const created = { id: "cs_new", object: "checkout.session", client_secret: "cs_new_secret_abc" };
  const sessionBody = () => stripeCalls.find((c) => c.method === "POST" && c.path === "/v1/checkout/sessions")!.body;

  it("opens the in-app form and creates the customer's Stripe record on their first payment", async () => {
    db({ ...payable(), stripe_customers: { data: null } });
    stripeRoutes["POST /v1/customers"] = () => ({ json: { id: "cus_1", object: "customer" } });
    stripeRoutes["POST /v1/checkout/sessions"] = () => ({ json: created });

    expect(await createMilestoneCheckout(milestone.id, "cust-1")).toEqual({ clientSecret: "cs_new_secret_abc", discountCents: 0 });
    const body = sessionBody();
    expect(body.get("ui_mode")).toBe("elements");
    expect(body.get("redirect_on_completion")).toBeNull();
    expect(body.get("customer")).toBe("cus_1");
    expect(body.get("saved_payment_method_options[payment_method_save]")).toBe("enabled");
    expect(body.get("success_url")).toBeNull();
    expect(body.get("payment_intent_data[metadata][milestone_id]")).toBe(milestone.id);
    expect(current.writes).toContainEqual(
      expect.objectContaining({ table: "stripe_customers", payload: { user_id: "cust-1", customer_id: "cus_1" } })
    );
  });

  const savedCustomer = () => {
    stripeRoutes["GET /v1/customers/cus_saved"] = () => ({ json: { id: "cus_saved", object: "customer" } });
  };

  it("reuses the customer's Stripe record so their saved cards show", async () => {
    db({ ...payable(), stripe_customers: { data: { customer_id: "cus_saved" } } });
    savedCustomer();
    stripeRoutes["POST /v1/checkout/sessions"] = () => ({ json: created });

    await createMilestoneCheckout(milestone.id, "cust-1");
    expect(stripeCalls.some((c) => c.path === "/v1/customers")).toBe(false);
    expect(sessionBody().get("customer")).toBe("cus_saved");
  });

  // The live database can hold an id made with the test key; with live keys
  // Stripe doesn't know it, and reusing it would make every payment fail.
  it("replaces a stored customer id that Stripe doesn't know (test id under live keys)", async () => {
    db({ ...payable(), stripe_customers: { data: { customer_id: "cus_testmode" } } });
    stripeRoutes["GET /v1/customers/cus_testmode"] = () => ({
      status: 404,
      json: { error: { code: "resource_missing", message: "No such customer", type: "invalid_request_error" } },
    });
    stripeRoutes["POST /v1/customers"] = () => ({ json: { id: "cus_live", object: "customer" } });
    stripeRoutes["POST /v1/checkout/sessions"] = () => ({ json: created });

    await createMilestoneCheckout(milestone.id, "cust-1");
    expect(sessionBody().get("customer")).toBe("cus_live");
    expect(current.writes).toContainEqual(
      expect.objectContaining({ table: "stripe_customers", op: "upsert", payload: { user_id: "cust-1", customer_id: "cus_live" } })
    );
  });

  it("doesn't create a duplicate customer when Stripe is briefly unreachable", async () => {
    db({ ...payable(), stripe_customers: { data: { customer_id: "cus_saved" } } });
    stripeRoutes["GET /v1/customers/cus_saved"] = () => ({ status: 500, json: { error: { message: "Server error", type: "api_error" } } });

    await expect(createMilestoneCheckout(milestone.id, "cust-1")).rejects.toThrow();
    expect(stripeCalls.some((c) => c.method === "POST")).toBe(false);
  });

  it("reopens the same form instead of starting a second payment", async () => {
    db({ ...payable({ checkout_session_id: "cs_open" }), stripe_customers: { data: { customer_id: "cus_saved" } } });
    stripeRoutes["GET /v1/checkout/sessions/cs_open"] = () => ({
      json: { id: "cs_open", object: "checkout.session", status: "open", ui_mode: "elements", client_secret: "cs_open_secret" },
    });

    expect(await createMilestoneCheckout(milestone.id, "cust-1")).toEqual({ clientSecret: "cs_open_secret", discountCents: 0 });
    expect(stripeCalls.some((c) => c.method === "POST")).toBe(false);
  });

  it.each(["hosted_page", "embedded_page"])("closes an open %s session from an older form so it can't also be paid", async (uiMode) => {
    db({ ...payable({ checkout_session_id: "cs_old" }), stripe_customers: { data: { customer_id: "cus_saved" } } });
    stripeRoutes["GET /v1/checkout/sessions/cs_old"] = () => ({
      json: { id: "cs_old", object: "checkout.session", status: "open", ui_mode: uiMode, client_secret: "cs_old_secret" },
    });
    stripeRoutes["POST /v1/checkout/sessions/cs_old/expire"] = () => ({ json: { id: "cs_old", object: "checkout.session", status: "expired" } });
    stripeRoutes["POST /v1/checkout/sessions"] = () => ({ json: created });
    savedCustomer();

    expect(await createMilestoneCheckout(milestone.id, "cust-1")).toEqual({ clientSecret: "cs_new_secret_abc", discountCents: 0 });
    expect(stripeCalls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /v1/checkout/sessions/cs_old",
      "POST /v1/checkout/sessions/cs_old/expire",
      "GET /v1/customers/cus_saved",
      "POST /v1/checkout/sessions",
    ]);
  });
});

describe("Stripe webhook", () => {
  async function signed(event: object, secret = "whsec_test_secret") {
    const payload = JSON.stringify(event);
    const header = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret });
    return new Request("https://evntly.test/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": header, "content-type": "application/json" },
      body: payload,
    }) as unknown as Parameters<typeof POST>[0];
  }
  const paidSession = (overrides: object = {}) => ({
    id: "evt_1",
    object: "event",
    type: "checkout.session.completed",
    data: { object: session(overrides) },
  });

  it("refuses wrongly signed events, logs the refusal (no body or secret) and alerts", async () => {
    db({});
    const forged = await signed(paidSession(), "whsec_attacker");
    expect((await POST(forged)).status).toBe(400);
    expect(current.writes).toEqual([
      expect.objectContaining({
        table: "stripe_webhook_rejections",
        op: "insert",
        payload: expect.objectContaining({ reason: "bad_signature", signature_present: true }),
      }),
    ]);
    const logged = JSON.stringify(current.writes[0].payload);
    expect(logged).not.toContain("whsec");
    expect(logged).not.toContain("cs_1");
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: "Stripe webhook rejected: bad_signature" }));
  });

  it("logs a missing signature separately from a wrong one, without an error alert", async () => {
    // Stripe always signs, so an unsigned call is someone else probing the URL:
    // keep the audit row, but don't alert or show it as a production error.
    db({});
    const req = new Request("https://evntly.test/api/stripe/webhook", { method: "POST", body: "{}" }) as unknown as Parameters<typeof POST>[0];
    expect((await POST(req)).status).toBe(400);
    expect(current.writes[0].payload).toEqual(expect.objectContaining({ reason: "missing_signature", signature_present: false }));
    expect(recordError).not.toHaveBeenCalled();
  });

  it("still alerts on a missing signature when the caller claims to be Stripe", async () => {
    // A real delivery with its header stripped (proxy/middleware) must not go quiet.
    db({});
    const req = new Request("https://evntly.test/api/stripe/webhook", {
      method: "POST",
      headers: { "user-agent": "Stripe/1.0 (+https://stripe.com/docs/webhooks)" },
      body: "{}",
    }) as unknown as Parameters<typeof POST>[0];
    expect((await POST(req)).status).toBe(400);
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: "Stripe webhook rejected: missing_signature" }));
  });

  it("refuses a session whose amount doesn't match the milestone, and alerts instead of retrying", async () => {
    db({
      stripe_webhook_events: { data: null },
      payment_milestones: { data: { ...milestone, funding_status: "unfunded" } },
      payment_plans: { data: plan },
    });
    const res = await POST(await signed(paidSession({ amount_total: 100 })));
    expect(res.status).toBe(200); // a mismatch won't fix itself; retries would only repeat it
    expect(funded()).toBe(false);
    expect(current.writes).toContainEqual(
      expect.objectContaining({ table: "stripe_webhook_events", payload: expect.objectContaining({ error: "rejected: amount_mismatch" }) })
    );
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("amount_mismatch") }));
  });

  it("refuses a session that isn't the one created for this milestone", async () => {
    db({
      stripe_webhook_events: { data: null },
      payment_milestones: { data: { ...milestone, funding_status: "unfunded", checkout_session_id: "cs_other" } },
      payment_plans: { data: plan },
    });
    expect((await POST(await signed(paidSession()))).status).toBe(200);
    expect(funded()).toBe(false);
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("session_mismatch") }));
  });

  it("asks Stripe to retry when Stripe itself can't be reached", async () => {
    db({
      stripe_webhook_events: { data: null },
      payment_milestones: { data: { ...milestone, funding_status: "unfunded" } },
      payment_plans: { data: plan },
    });
    stripeRoutes["GET /v1/payment_intents/pi_1"] = () => ({ status: 500, json: { error: { message: "down", type: "api_error" } } });
    expect((await POST(await signed(paidSession()))).status).toBe(500);
    expect(funded()).toBe(false);
  });

  it("marks a verified payment funded using the real charge id", async () => {
    db({
      stripe_webhook_events: { data: null },
      payment_milestones: { data: { ...milestone, funding_status: "unfunded" } },
      "payment_milestones:update": { data: { id: milestone.id } },
      payment_plans: { data: plan },
      "rpc:claim_milestone_payout": { data: [] },
    });
    paidIntent();
    expect((await POST(await signed(paidSession()))).status).toBe(200);
    expect(current.writes).toContainEqual(
      expect.objectContaining({
        table: "payment_milestones",
        payload: expect.objectContaining({ funding_status: "funded", charge_id: "ch_real", payment_intent_id: "pi_1" }),
      })
    );
  });

  it("ignores an event it has already processed", async () => {
    db({ stripe_webhook_events: { data: { processed_at: "2026-10-21T00:00:00Z" } } });
    const res = await POST(await signed(paidSession()));
    expect(await res.json()).toEqual({ received: true, duplicate: true });
    expect(current.writes).toHaveLength(0);
  });
});

describe("chargebacks", () => {
  async function signedDispute() {
    const payload = JSON.stringify({
      id: "evt_dispute",
      object: "event",
      type: "charge.dispute.created",
      data: { object: { id: "dp_1", object: "dispute", charge: "ch_new", payment_intent: "pi_1", reason: "fraudulent" } },
    });
    const header = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: "whsec_test_secret" });
    return new Request("https://evntly.test/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": header, "content-type": "application/json" },
      body: payload,
    }) as unknown as Parameters<typeof POST>[0];
  }
  const target = { id: milestone.id, plan_id: "plan-1", name: "Event night" };
  const froze = () =>
    current.writes.some(
      (w) => w.table === "payment_milestones" && (w.payload as { work_status?: string })?.work_status === "disputed"
    );

  it("freezes the milestone when the charge is already on it", async () => {
    db({ stripe_webhook_events: { data: null }, "payment_milestones?charge_id": { data: target } });
    expect((await POST(await signedDispute())).status).toBe(200);
    expect(froze()).toBe(true);
    expect(stripeCalls).toHaveLength(0);
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Chargeback") }));
  });

  // Seen in the Stripe sandbox: the dispute arrived a second before
  // checkout.session.completed, while the milestone had no charge id yet.
  it("still freezes the milestone when the dispute arrives before the payment is recorded", async () => {
    db({
      stripe_webhook_events: { data: null },
      "payment_milestones?charge_id": { data: null },
      "payment_milestones?id": { data: target },
    });
    stripeRoutes["GET /v1/payment_intents/pi_1"] = () => ({
      json: { id: "pi_1", object: "payment_intent", status: "succeeded", metadata: { milestone_id: milestone.id } },
    });
    expect((await POST(await signedDispute())).status).toBe(200);
    expect(froze()).toBe(true);
    expect(current.writes).toContainEqual(
      expect.objectContaining({ table: "payment_events", payload: expect.objectContaining({ event: "chargeback_opened" }) })
    );
  });

  it("ignores disputes on payments that aren't for a milestone", async () => {
    db({ stripe_webhook_events: { data: null }, "payment_milestones?charge_id": { data: null } });
    stripeRoutes["GET /v1/payment_intents/pi_1"] = () => ({ json: { id: "pi_1", object: "payment_intent", metadata: {} } });
    expect((await POST(await signedDispute())).status).toBe(200);
    expect(current.writes.some((w) => w.table === "payment_milestones" || w.table === "payment_events")).toBe(false);
  });

  it("asks Stripe to retry if the milestone named on the payment can't be found", async () => {
    db({
      stripe_webhook_events: { data: null },
      "payment_milestones?charge_id": { data: null },
      "payment_milestones?id": { data: null },
    });
    stripeRoutes["GET /v1/payment_intents/pi_1"] = () => ({
      json: { id: "pi_1", object: "payment_intent", metadata: { milestone_id: milestone.id } },
    });
    expect((await POST(await signedDispute())).status).toBe(500);
    expect(froze()).toBe(false);
  });
});

describe("refundMilestone", () => {
  const paidOut = {
    ...milestone,
    funding_status: "funded",
    payout_status: "paid",
    transfer_id: "tr_1",
    payment_intent_id: "pi_1",
    payout_cents: 32550,
  };
  const refundEvents = () =>
    current.writes
      .filter((w) => w.table === "payment_events")
      .map((w) => (w.payload as { event: string }).event);
  const subjects = () => notify.mock.calls.map((c) => (c[0] as { subject: string }).subject);
  // The conditional "funded → refunded" write wins and returns the row as it now is.
  const refundedRow = { data: { ...paidOut, payout_status: "reversed", funding_status: "refunded" } };
  const reversalOk = () => (stripeRoutes["POST /v1/transfers/tr_1/reversals"] = () => ({ json: { id: "trr_1", object: "transfer_reversal" } }));
  const refundOk = () => (stripeRoutes["POST /v1/refunds"] = () => ({ json: { id: "re_1", object: "refund", status: "succeeded", amount: 35000 } }));

  it("pulls back the vendor's payout, then refunds the customer, and tells both", async () => {
    db({ payment_milestones: { data: paidOut }, "payment_milestones:update": refundedRow, payment_plans: { data: plan } });
    reversalOk();
    refundOk();
    expect(await refundMilestone(milestone.id, "Customer cancelled")).toEqual({ refundedCents: 35000 });
    expect(stripeCalls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /v1/transfers/tr_1/reversals", "POST /v1/refunds"]);
    expect(refundEvents()).toEqual(["payout_reversed", "refunded"]);
    expect(subjects()).toEqual(["Refund issued: Event night", "Payout reversed: Event night"]);
    const vendorMail = notify.mock.calls[1][0] as { lines: string[] };
    expect(vendorMail.lines.join(" ")).toContain("$325.50 of what was released to you for it has been taken back");
  });

  it("tells the vendor their balance isn't touched when the payment hadn't been released", async () => {
    const held = { ...paidOut, payout_status: "not_started", transfer_id: null };
    db({ payment_milestones: { data: held }, "payment_milestones:update": { data: { ...held, funding_status: "refunded" } }, payment_plans: { data: plan } });
    refundOk();
    expect(await refundMilestone(milestone.id, "Customer cancelled")).toEqual({ refundedCents: 35000 });
    expect(stripeCalls.map((c) => c.path)).toEqual(["/v1/refunds"]);
    expect(subjects()).toEqual(["Refund issued: Event night", "Payment refunded: Event night"]);
    expect((notify.mock.calls[1][0] as { lines: string[] }).lines.join(" ")).toContain("isn't affected");
  });

  it("refunds nothing, and says why, when the vendor's balance can't cover the reversal", async () => {
    db({ payment_milestones: { data: paidOut }, payment_plans: { data: plan } });
    stripeRoutes["POST /v1/transfers/tr_1/reversals"] = () => ({
      status: 400,
      json: { error: { message: "Insufficient funds in the connected account.", type: "invalid_request_error" } },
    });
    stripeRoutes["GET /v1/transfers/tr_1"] = () => ({ json: { id: "tr_1", object: "transfer", amount: 32550, amount_reversed: 0 } });
    const res = await refundMilestone(milestone.id, "Customer cancelled");
    expect(res.error).toMatch(/couldn't be taken back, so nothing was refunded/);
    expect(res.error).toMatch(/Insufficient funds/);
    expect(stripeCalls.some((c) => c.path === "/v1/refunds")).toBe(false);
    expect(refundEvents()).toEqual(["reversal_failed"]);
    // The refund was claimed before calling Stripe, then given back: nothing else changed.
    expect(current.writes.filter((w) => w.table === "payment_milestones").map((w) => w.payload)).toEqual([
      { refunded_cents: 35000 },
      { refunded_cents: 0 },
    ]);
    expect(notify).not.toHaveBeenCalled();
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("reversal failed") }));
  });

  it("carries on when an earlier attempt already reversed the payout", async () => {
    db({ payment_milestones: { data: paidOut }, "payment_milestones:update": refundedRow, payment_plans: { data: plan } });
    stripeRoutes["POST /v1/transfers/tr_1/reversals"] = () => ({
      status: 400,
      json: { error: { message: "Transfer has already been fully reversed.", type: "invalid_request_error" } },
    });
    stripeRoutes["GET /v1/transfers/tr_1"] = () => ({ json: { id: "tr_1", object: "transfer", amount: 32550, amount_reversed: 32550 } });
    refundOk();
    expect(await refundMilestone(milestone.id, "Customer cancelled")).toEqual({ refundedCents: 35000 });
    expect(refundEvents()).toEqual(["payout_reversed", "refunded"]);
  });

  it("says plainly when the payout came back but the refund failed, and a retry doesn't reverse twice", async () => {
    db({ payment_milestones: { data: paidOut }, payment_plans: { data: plan } });
    reversalOk();
    stripeRoutes["POST /v1/refunds"] = () => ({ status: 500, json: { error: { message: "Stripe is down.", type: "api_error" } } });
    const res = await refundMilestone(milestone.id, "Customer cancelled");
    expect(res.error).toMatch(/payout was taken back, but the refund to the customer failed/);
    expect(refundEvents()).toEqual(["payout_reversed", "refund_failed"]);
    expect(current.writes).toContainEqual(
      expect.objectContaining({ table: "payment_milestones", payload: { reversed_cents: 32550, payout_status: "reversed" } })
    );

    // Retry: the payout is already reversed, so only the refund is attempted, with a new key.
    const firstKey = stripeCalls.find((c) => c.path === "/v1/refunds")!.headers["idempotency-key"];
    stripeCalls = [];
    db({
      payment_milestones: { data: { ...paidOut, payout_status: "reversed", reversed_cents: 32550 } },
      "payment_milestones:update": refundedRow,
      payment_plans: { data: plan },
    });
    refundOk();
    expect(await refundMilestone(milestone.id, "Customer cancelled")).toEqual({ refundedCents: 35000 });
    expect(stripeCalls.map((c) => c.path)).toEqual(["/v1/refunds"]);
    expect(stripeCalls[0].headers["idempotency-key"]).not.toBe(firstKey);
  });

  it("moves no money when another refund or payout changed the payment first", async () => {
    db({ payment_milestones: { data: paidOut }, "payment_milestones:update": { data: null }, payment_plans: { data: plan } });
    reversalOk();
    refundOk();
    const res = await refundMilestone(milestone.id, "Customer cancelled");
    expect(res.error).toMatch(/changed a moment ago/);
    expect(stripeCalls).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it("reports a completed refund as done even if the email afterwards fails", async () => {
    db({ payment_milestones: { data: paidOut }, "payment_milestones:update": refundedRow, payment_plans: { data: plan } });
    reversalOk();
    refundOk();
    notify.mockImplementationOnce(() => {
      throw new Error("`after` was called outside a request scope");
    });
    expect(await refundMilestone(milestone.id, "Customer cancelled")).toEqual({ refundedCents: 35000 });
    expect(refundEvents()).toEqual(["payout_reversed", "refunded"]);
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Post-refund") }));
  });

  it("logs a failed refund when Stripe refuses it", async () => {
    db({ payment_milestones: { data: { ...paidOut, payout_status: "not_started", transfer_id: null } }, payment_plans: { data: plan } });
    stripeRoutes["POST /v1/refunds"] = () => ({
      status: 400,
      json: { error: { message: "Charge already refunded", type: "invalid_request_error" } },
    });
    const res = await refundMilestone(milestone.id, "Customer cancelled");
    expect(res.error).toContain("already refunded");
    expect(refundEvents()).toEqual(["refund_failed"]);
  });
});

describe("refunds and reversals made in the Stripe dashboard", () => {
  const charge = (amountRefunded: number) => ({ id: "ch_1", object: "charge", amount: 35000, amount_refunded: amountRefunded }) as never;
  const subjects = () => notify.mock.calls.map((c) => (c[0] as { subject: string }).subject);

  it("records a full refund once and tells both parties", async () => {
    db({
      payment_milestones: { data: { id: milestone.id, plan_id: "plan-1" } },
      "payment_milestones:update": { data: { ...milestone, funding_status: "refunded", payout_status: "not_started" } },
      payment_plans: { data: plan },
    });
    await handleChargeRefunded(charge(35000));
    expect(subjects()).toEqual(["Refund issued: Event night", "Payment refunded: Event night"]);
    expect(recordError).not.toHaveBeenCalled();
  });

  it("alerts when the vendor was already paid and nobody reversed the payout", async () => {
    db({
      payment_milestones: { data: { id: milestone.id, plan_id: "plan-1" } },
      "payment_milestones:update": { data: { ...milestone, funding_status: "refunded", payout_status: "paid" } },
      payment_plans: { data: plan },
    });
    await handleChargeRefunded(charge(35000));
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("wasn't reversed") }));
  });

  it("calls a partial refund a partial refund", async () => {
    db({
      payment_milestones: { data: { id: milestone.id, plan_id: "plan-1" } },
      "payment_milestones:update": { data: { ...milestone, funding_status: "partially_refunded", payout_status: "not_started" } },
      payment_plans: { data: plan },
    });
    await handleChargeRefunded(charge(10000));
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: { funding_status: "partially_refunded", refunded_cents: 10000 } }));
    const mail = notify.mock.calls[0][0] as { heading: string; lines: string[] };
    expect(mail.heading).toBe("Part of your payment has been refunded");
    expect(mail.lines[0]).toContain("$100");
  });

  it("does nothing on a repeat delivery", async () => {
    db({ payment_milestones: { data: { id: milestone.id, plan_id: "plan-1" } }, "payment_milestones:update": { data: null } });
    await handleChargeRefunded(charge(35000));
    expect(notify).not.toHaveBeenCalled();
    expect(current.writes.some((w) => w.table === "payment_events")).toBe(false);
  });

  it("tells the vendor when their payout is reversed in the dashboard", async () => {
    db({
      payment_milestones: { data: { id: milestone.id, plan_id: "plan-1", payout_status: "paid", transfer_id: "tr_1" } },
      "payment_milestones:update": { data: { ...milestone, payout_status: "reversed" } },
      payment_plans: { data: plan },
    });
    await handleTransfer({ id: "tr_1", amount: 32550, amount_reversed: 32550, reversed: true, metadata: { milestone_id: milestone.id } } as never);
    expect(subjects()).toEqual(["Payout reversed: Event night"]);
  });

  it("flags a partial reversal for a person instead of guessing", async () => {
    db({ payment_milestones: { data: { id: milestone.id, plan_id: "plan-1", payout_status: "paid", transfer_id: "tr_1" } } });
    await handleTransfer({ id: "tr_1", amount: 32550, amount_reversed: 1000, reversed: false, metadata: { milestone_id: milestone.id } } as never);
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("partly reversed") }));
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("removeStripeCustomerData (account deletion)", () => {
  it("deletes the Stripe customer, which removes their saved cards, and forgets the mapping", async () => {
    db({ stripe_customers: { data: { customer_id: "cus_1" } } });
    stripeRoutes["DELETE /v1/customers/cus_1"] = () => ({ json: { id: "cus_1", object: "customer", deleted: true } });

    expect(await removeStripeCustomerData("cust-1")).toEqual({ removed: true });
    expect(stripeCalls.map((c) => `${c.method} ${c.path}`)).toEqual(["DELETE /v1/customers/cus_1"]);
    expect(current.writes).toContainEqual(expect.objectContaining({ table: "stripe_customers", op: "delete" }));
    // Payment history stays: nothing touches the payment tables.
    expect(current.writes.some((w) => w.table.startsWith("payment_"))).toBe(false);
  });

  it("does nothing when the customer never saved a card", async () => {
    db({ stripe_customers: { data: null } });
    expect(await removeStripeCustomerData("cust-1")).toEqual({ removed: false });
    expect(stripeCalls).toHaveLength(0);
  });

  it("forgets a customer Stripe no longer has (deleted, or made with the other key)", async () => {
    db({ stripe_customers: { data: { customer_id: "cus_gone" } } });
    stripeRoutes["DELETE /v1/customers/cus_gone"] = () => ({
      status: 404,
      json: { error: { code: "resource_missing", message: "No such customer", type: "invalid_request_error" } },
    });
    expect(await removeStripeCustomerData("cust-1")).toEqual({ removed: true });
    expect(current.writes).toContainEqual(expect.objectContaining({ table: "stripe_customers", op: "delete" }));
  });

  it("keeps the mapping and reports the error if Stripe refuses", async () => {
    db({ stripe_customers: { data: { customer_id: "cus_1" } } });
    stripeRoutes["DELETE /v1/customers/cus_1"] = () => ({ status: 500, json: { error: { message: "Server error", type: "api_error" } } });
    const res = await removeStripeCustomerData("cust-1");
    expect(res.removed).toBe(false);
    expect(res.error).toBeTruthy();
    expect(current.writes).toHaveLength(0);
  });
});

describe("ensureConnectedAccount (vendor payout setup)", () => {
  const account = { id: "acct_new", object: "account" };

  it("uses a fresh Stripe key on every attempt, so one failure doesn't block the retry", async () => {
    db({ stripe_accounts: { data: null } });
    let fail = true;
    stripeRoutes["POST /v1/accounts"] = () =>
      fail
        ? { status: 400, json: { error: { message: "Platform can't be the losses collector", type: "invalid_request_error" } } }
        : { json: account };

    await expect(ensureConnectedAccount("vendor-1", "v@example.com")).rejects.toThrow();
    fail = false;
    expect(await ensureConnectedAccount("vendor-1", "v@example.com")).toBe("acct_new");

    const keys = stripeCalls.map((c) => c.headers["idempotency-key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^connect-account-vendor-1-/);
    expect(keys[0]).not.toBe(keys[1]);
    // Only the successful attempt is saved.
    expect(current.writes.filter((w) => w.table === "stripe_accounts")).toHaveLength(1);
  });

  it("reuses the saved account without calling Stripe", async () => {
    db({ stripe_accounts: { data: { account_id: "acct_saved" } } });
    expect(await ensureConnectedAccount("vendor-1", "v@example.com")).toBe("acct_saved");
    expect(stripeCalls).toHaveLength(0);
  });

  it("returns the account another click already saved when two attempts race", async () => {
    let reads = 0;
    const results: Parameters<typeof fakeSupabase>[0]["results"] = {
      "stripe_accounts:insert": { data: null, error: { code: "23505", message: "duplicate key" } },
    };
    Object.defineProperty(results, "stripe_accounts", {
      get: () => ({ data: reads++ === 0 ? null : { account_id: "acct_first" } }),
    });
    db(results);
    stripeRoutes["POST /v1/accounts"] = () => ({ json: account });

    expect(await ensureConnectedAccount("vendor-1", "v@example.com")).toBe("acct_first");
  });
});

describe("confirmCheckoutSession (one path for webhook, browser and sweep)", () => {
  const unpaid = { ...milestone, funding_status: "unfunded", payout_status: "not_started", charge_id: null };
  const ready = (overrides: Parameters<typeof fakeSupabase>[0]["results"] = {}) =>
    db({
      payment_milestones: { data: unpaid },
      "payment_milestones:update": { data: { id: milestone.id } },
      payment_plans: { data: plan },
      "rpc:claim_milestone_payout": { data: [] },
      ...overrides,
    });
  const events = () => current.writes.filter((w) => w.table === "payment_events").map((w) => (w.payload as { event: string }).event);

  it("records the payment from the customer's browser when the webhook is down", async () => {
    ready();
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session() });
    paidIntent();

    const res = await confirmCheckoutSession("cs_1", { source: "browser", customerUserId: "cust-1" });
    expect(res).toEqual({ status: "funded", milestoneId: milestone.id, newly: true });
    expect(current.writes).toContainEqual(
      expect.objectContaining({
        table: "payment_milestones",
        op: "update",
        payload: expect.objectContaining({ funding_status: "funded", charge_id: "ch_real", confirmed_via: "browser", webhook_confirmed_at: null }),
      })
    );
    expect(events()).toEqual(["payment_received"]);
    // The vendor hears the money is held; the customer gets a receipt.
    expect(notify.mock.calls.map((c) => (c[0] as { subject: string }).subject)).toEqual([
      "Payment received: Event night",
      "Payment confirmed: Event night",
    ]);
  });

  it("puts the payment reference and Stripe's card receipt in the customer's email", async () => {
    ready();
    paidIntent({ latest_charge: { id: "ch_real", object: "charge", receipt_url: "https://pay.stripe.com/receipts/r_1" } });
    await confirmCheckoutSession(session() as never, { source: "webhook" });
    const receipt = notify.mock.calls.map((c) => c[0] as { subject: string; lines: string[] }).find((n) => n.subject.startsWith("Payment confirmed"))!;
    expect(receipt.lines).toContain("Payment reference: pi_1");
    expect(receipt.lines).toContain("Your card receipt: https://pay.stripe.com/receipts/r_1");
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ charge_id: "ch_real" }) }));
  });

  it("records a payment after the browser closed, from the sweep", async () => {
    ready();
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session() });
    paidIntent();
    const res = await confirmCheckoutSession("cs_1", { source: "reconcile" });
    expect(res).toMatchObject({ status: "funded", newly: true });
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ confirmed_via: "reconcile" }) }));
  });

  it("sends nothing twice when the webhook and the browser confirm at the same moment", async () => {
    // The browser's conditional UPDATE matched nothing: the webhook got there first.
    ready({ "payment_milestones:update": { data: null } });
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session() });
    paidIntent();

    const res = await confirmCheckoutSession("cs_1", { source: "browser", customerUserId: "cust-1" });
    expect(res).toEqual({ status: "funded", milestoneId: milestone.id, newly: false });
    expect(events()).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
    expect(stripeCalls.some((c) => c.path === "/v1/transfers")).toBe(false);
  });

  it("treats a repeat confirmation of the same payment as done, and notes the webhook arrived", async () => {
    ready({ payment_milestones: { data: { ...unpaid, funding_status: "funded", payment_intent_id: "pi_1", webhook_confirmed_at: null } } });
    const res = await confirmCheckoutSession(session() as never, { source: "webhook" });
    expect(res).toEqual({ status: "funded", milestoneId: milestone.id, newly: false });
    expect(current.writes).toEqual([
      expect.objectContaining({ table: "payment_milestones", payload: { webhook_confirmed_at: expect.any(String) } }),
    ]);
    expect(stripeCalls).toHaveLength(0);
  });

  it("flags a second, different payment for a milestone that's already paid", async () => {
    ready({ payment_milestones: { data: { ...unpaid, funding_status: "funded", payment_intent_id: "pi_first" } } });
    const res = await confirmCheckoutSession(session() as never, { source: "webhook" });
    expect(res).toMatchObject({ status: "rejected", reason: "milestone_already_paid" });
    expect(funded()).toBe(false);
    expect(recordError).toHaveBeenCalled();
  });

  it("refuses to confirm someone else's payment from the browser", async () => {
    ready();
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session() });
    const res = await confirmCheckoutSession("cs_1", { source: "browser", customerUserId: "intruder" });
    expect(res).toMatchObject({ status: "rejected", reason: "not_plan_customer" });
    expect(funded()).toBe(false);
  });

  it.each([
    ["amount", { amount_total: 100 }, "amount_mismatch"],
    ["currency", { currency: "usd" }, "amount_mismatch"],
    ["plan", { metadata: { milestone_id: milestone.id, plan_id: "plan-other" } }, "plan_mismatch"],
    ["session id", { id: "cs_other" }, "session_mismatch"],
  ])("refuses a session with the wrong %s", async (_label, overrides, reason) => {
    ready();
    const res = await confirmCheckoutSession(session(overrides) as never, { source: "webhook" });
    expect(res).toMatchObject({ status: "rejected", reason });
    expect(funded()).toBe(false);
  });

  it("checks the PaymentIntent, not just the session: amount actually received", async () => {
    ready();
    paidIntent({ amount_received: 100 });
    const res = await confirmCheckoutSession(session() as never, { source: "webhook" });
    expect(res).toMatchObject({ status: "rejected", reason: "amount_mismatch" });
    expect(funded()).toBe(false);
  });

  it("refuses a PaymentIntent made for a different milestone", async () => {
    ready();
    paidIntent({ metadata: { milestone_id: "22222222-2222-4222-8222-222222222222" } });
    expect(await confirmCheckoutSession(session() as never, { source: "webhook" })).toMatchObject({ reason: "payment_intent_mismatch" });
  });

  it("holds a delayed payment as processing instead of calling it paid", async () => {
    ready({ "payment_milestones:update": { data: { id: milestone.id } } });
    const res = await confirmCheckoutSession(session({ payment_status: "unpaid" }) as never, { source: "webhook" });
    expect(res).toEqual({ status: "processing", milestoneId: milestone.id });
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: { funding_status: "processing" } }));
    expect(funded()).toBe(false);
    expect(events()).toEqual(["payment_processing"]);
  });

  it("records a delayed payment once it succeeds (async_payment_succeeded)", async () => {
    ready({ payment_milestones: { data: { ...unpaid, funding_status: "processing" } } });
    paidIntent();
    expect(await confirmCheckoutSession(session() as never, { source: "webhook" })).toMatchObject({ status: "funded", newly: true });
  });

  it("reports an open session as still open, without recording anything", async () => {
    ready();
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session({ status: "open", payment_status: "unpaid", payment_intent: null }) });
    expect(await confirmCheckoutSession("cs_1", { source: "browser", customerUserId: "cust-1" })).toEqual({ status: "open", milestoneId: milestone.id });
    expect(current.writes).toHaveLength(0);
  });

  it("reopens the milestone for payment when the session expired unpaid", async () => {
    ready({ "payment_milestones:update": { data: { id: milestone.id, plan_id: "plan-1", name: "Event night" } } });
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session({ status: "expired", payment_status: "unpaid", payment_intent: null }) });
    expect(await confirmCheckoutSession("cs_1", { source: "reconcile" })).toEqual({ status: "expired", milestoneId: milestone.id });
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: { funding_status: "unfunded", checkout_session_id: null } }));
  });

  it("ignores Checkout sessions that aren't Evntly milestone payments", async () => {
    ready();
    expect(await confirmCheckoutSession(session({ metadata: {}, client_reference_id: null }) as never, { source: "webhook" })).toEqual({ status: "ignored" });
  });
});

describe("handleCheckoutFailed (delayed payment failed)", () => {
  it("marks it failed and tells the customer they weren't charged", async () => {
    db({
      "payment_milestones:update": { data: { id: milestone.id, plan_id: "plan-1", name: "Event night" } },
      payment_plans: { data: plan },
    });
    const { handleCheckoutFailed } = await import("@/lib/payments/server");
    await handleCheckoutFailed(session({ payment_status: "unpaid" }) as never, true);
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: { funding_status: "failed", checkout_session_id: null } }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ subject: "Payment didn't go through: Event night" }));
  });

  it("does nothing once the milestone is already paid (out-of-order events)", async () => {
    db({ "payment_milestones:update": { data: null } });
    const { handleCheckoutFailed } = await import("@/lib/payments/server");
    await handleCheckoutFailed(session() as never, true);
    expect(notify).not.toHaveBeenCalled();
    expect(current.writes.some((w) => w.table === "payment_events")).toBe(false);
  });
});

describe("reconcilePendingPayments", () => {
  it("confirms each in-flight checkout and alerts on payments that never got their webhook", async () => {
    db({
      payment_milestones: { data: [{ id: milestone.id, checkout_session_id: "cs_1" }] },
    });
    // Each listed session is re-read from Stripe; this one is still open.
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session({ status: "open", payment_status: "unpaid", payment_intent: null }) });
    const res = await reconcilePendingPayments();
    expect(stripeCalls.map((c) => c.path)).toContain("/v1/checkout/sessions/cs_1");
    // The fake returns the same list for the "missing webhook" query.
    expect(res.webhook_missing).toBe(1);
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Stripe webhook missing") }));
  });
});

describe("getWebhookHealth", () => {
  const iso = (minsAgo: number) => new Date(Date.now() - minsAgo * 60_000).toISOString();
  function health(results: Parameters<typeof fakeSupabase>[0]["results"]) {
    db(results);
    return getWebhookHealth();
  }

  it("calls a quiet week with no payment activity idle, not broken", async () => {
    const h = await health({ stripe_webhook_events: { data: null }, stripe_webhook_rejections: { data: null }, payment_milestones: { data: null }, payment_events: { data: null } });
    expect(h.status).toBe("idle");
  });

  it("calls refusals since the last good delivery failing", async () => {
    const h = await health({
      stripe_webhook_events: { data: { received_at: iso(120) } },
      stripe_webhook_rejections: { data: { received_at: iso(5), reason: "bad_signature" }, count: 1 },
    });
    expect(h.status).toBe("failing");
    expect(h.summary).toMatch(/bad_signature/);
  });

  it("calls old refusals followed by good deliveries degraded", async () => {
    const h = await health({
      stripe_webhook_events: { data: { received_at: iso(1) } },
      stripe_webhook_rejections: { data: { received_at: iso(60), reason: "bad_signature" }, count: 1 },
    });
    expect(h.status).toBe("degraded");
  });

  it("calls recent processed deliveries healthy", async () => {
    const h = await health({ stripe_webhook_events: { data: { received_at: iso(30) } }, stripe_webhook_rejections: { data: null } });
    expect(h.status).toBe("healthy");
  });
});

describe("Stripe customer creation (retry after a failure)", () => {
  it("uses a fresh key on each attempt so one failure doesn't block the next", async () => {
    const settings = { data: [{ key: "payments_enabled", value: "true" }] };
    const payable = {
      app_settings: settings,
      payment_milestones: { data: { ...milestone, kind: "deposit", funding_status: "unfunded", checkout_session_id: null } },
      payment_plans: { data: plan },
      stripe_accounts: { data: { transfers_active: true } },
      bookings: { data: { id: "b-1", provider_name: "Lens & Light", event_date: "2027-07-10" } },
      stripe_customers: { data: null },
    };
    db(payable);
    let fail = true;
    stripeRoutes["POST /v1/customers"] = () =>
      fail ? { status: 400, json: { error: { message: "nope", type: "invalid_request_error" } } } : { json: { id: "cus_ok", object: "customer" } };
    stripeRoutes["POST /v1/checkout/sessions"] = () => ({ json: { id: "cs_new", object: "checkout.session", client_secret: "s" } });

    await expect(createMilestoneCheckout(milestone.id, "cust-1")).rejects.toThrow();
    fail = false;
    db(payable);
    expect(await createMilestoneCheckout(milestone.id, "cust-1")).toEqual({ clientSecret: "s", discountCents: 0 });
    const keys = stripeCalls.filter((c) => c.path === "/v1/customers").map((c) => c.headers["idempotency-key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });
});

describe("syncConnectedAccount (vendor finishes payout setup)", () => {
  const account = (transfers: string) => ({ id: "acct_1", object: "account", capabilities: { transfers }, details_submitted: true }) as never;
  const results = (wasActive: boolean, unpaid: unknown[]) => ({
    stripe_accounts: { data: { user_id: "vendor-1", transfers_active: wasActive } },
    payment_plans: { data: [plan] },
    payment_milestones: { data: unpaid },
  });

  it("emails customers who were waiting to pay", async () => {
    db(results(false, [{ id: milestone.id }]));
    await syncConnectedAccount(account("active"));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ subject: "You can now pay through Evntly" }));
  });

  it("stays quiet on later updates, and when nothing is waiting", async () => {
    db(results(true, [{ id: milestone.id }]));
    await syncConnectedAccount(account("active"));
    db(results(false, []));
    await syncConnectedAccount(account("active"));
    db(results(false, [{ id: milestone.id }]));
    await syncConnectedAccount(account("pending"));
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("partial refund maths", () => {
  // $350 payment, 7% commission: vendor's share $325.50, Evntly $24.50.
  const base = { amountCents: 35000, commissionBps: 700, refundedCents: 0, transferredCents: null, reversedCents: 0 };

  it("splits a refund in proportion between the vendor and Evntly's commission", () => {
    const r = planRefund({ ...base, refundCents: 10000 });
    expect(r).toEqual({ vendorCents: 9300, commissionCents: 700, reverseCents: 0, full: false });
  });

  it("adds up exactly to a full refund across several partial ones", () => {
    let refunded = 0;
    let vendor = 0;
    let commission = 0;
    for (const part of [3333, 3333, 3334, 25000]) {
      const r = planRefund({ ...base, refundedCents: refunded, refundCents: part });
      refunded += part;
      vendor += r.vendorCents;
      commission += r.commissionCents;
    }
    expect(refunded).toBe(35000);
    expect(vendor).toBe(vendorPayoutCents(35000, 700));
    expect(commission).toBe(commissionCents(35000, 700));
  });

  it("takes back the vendor's share when they've been paid, and never more than was sent", () => {
    const paid = { ...base, transferredCents: 32550 };
    expect(planRefund({ ...paid, refundCents: 10000 }).reverseCents).toBe(9300);
    expect(planRefund({ ...paid, refundedCents: 10000, reversedCents: 9300, refundCents: 25000 }).reverseCents).toBe(32550 - 9300);
  });

  it("accounts for a vendor who was paid less because part was refunded before release", () => {
    // $100 refunded before release: vendor was sent their share of $250.
    const sent = vendorPayoutAfterRefunds(35000, 700, 10000);
    expect(sent).toBe(32550 - 9300);
    // Refunding the rest takes back exactly what was sent.
    const r = planRefund({ ...base, refundedCents: 10000, refundCents: 25000, transferredCents: sent });
    expect(r.reverseCents).toBe(sent);
    expect(r.full).toBe(true);
  });

  it("refuses to refund more than what's left", () => {
    expect(() => planRefund({ ...base, refundedCents: 30000, refundCents: 6000 })).toThrow();
    expect(() => vendorRefundShare(35000, 700, 40000)).toThrow();
  });
});

describe("refundMilestone: partial refunds", () => {
  const paidOut = { ...milestone, funding_status: "funded", payout_status: "paid", transfer_id: "tr_1", payment_intent_id: "pi_1", payout_cents: 32550, refunded_cents: 0, reversed_cents: 0 };

  it("takes back only the vendor's share and refunds the part asked for", async () => {
    db({
      payment_milestones: { data: paidOut },
      "payment_milestones:update": { data: { ...paidOut, funding_status: "partially_refunded", refunded_cents: 10000, reversed_cents: 9300 } },
      payment_plans: { data: plan },
    });
    stripeRoutes["POST /v1/transfers/tr_1/reversals"] = () => ({ json: { id: "trr_1", object: "transfer_reversal" } });
    stripeRoutes["POST /v1/refunds"] = () => ({ json: { id: "re_1", object: "refund", status: "succeeded", amount: 10000 } });

    expect(await refundMilestone(milestone.id, "Shorter set", { amountCents: 10000, actorUserId: "admin-1" })).toEqual({ refundedCents: 10000 });
    const reversal = stripeCalls.find((c) => c.path === "/v1/transfers/tr_1/reversals")!;
    expect(reversal.body.get("amount")).toBe("9300");
    expect(stripeCalls.find((c) => c.path === "/v1/refunds")!.body.get("amount")).toBe("10000");
    // Payout only partly taken back: it stays "paid".
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: { reversed_cents: 9300 } }));
    expect(current.writes).toContainEqual(
      expect.objectContaining({ payload: { funding_status: "partially_refunded", refund_id: "re_1" } })
    );
    // Claimed before any money moved.
    expect(current.writes.find((w) => w.table === "payment_milestones")!.payload).toEqual({ refunded_cents: 10000 });
    const logged = current.writes.filter((w) => w.table === "payment_events").map((w) => w.payload as Record<string, unknown>);
    expect(logged.map((e) => e.event)).toEqual(["payout_reversed", "partially_refunded"]);
    expect(logged.every((e) => e.actor_user_id === "admin-1")).toBe(true);
    expect(logged[1].detail).toMatchObject({ refund_cents: 10000, vendor_share_cents: 9300, commission_returned_cents: 700 });
    const vendorMail = notify.mock.calls[1][0] as { subject: string; lines: string[] };
    expect(vendorMail.subject).toBe("Payout reversed: Event night");
    expect(vendorMail.lines.join(" ")).toContain("$93 of what was released");
  });

  it("refunds a held payment without touching Stripe transfers, and tells the vendor what they'll get", async () => {
    const held = { ...paidOut, payout_status: "not_started", transfer_id: null, payout_cents: null };
    db({
      payment_milestones: { data: held },
      "payment_milestones:update": { data: { ...held, funding_status: "partially_refunded", refunded_cents: 10000 } },
      payment_plans: { data: plan },
    });
    stripeRoutes["POST /v1/refunds"] = () => ({ json: { id: "re_1", object: "refund", status: "succeeded", amount: 10000 } });
    await refundMilestone(milestone.id, "Shorter set", { amountCents: 10000 });
    expect(stripeCalls.map((c) => c.path)).toEqual(["/v1/refunds"]);
    expect((notify.mock.calls[1][0] as { lines: string[] }).lines.join(" ")).toContain("you'll receive $232.50");
  });

  it("refuses an amount bigger than what's left, before calling Stripe", async () => {
    db({ payment_milestones: { data: { ...paidOut, funding_status: "partially_refunded", refunded_cents: 30000 } }, payment_plans: { data: plan } });
    const res = await refundMilestone(milestone.id, "Too much", { amountCents: 6000 });
    expect(res.error).toBe("You can refund up to $50 of this payment.");
    expect(stripeCalls).toHaveLength(0);
  });

  it("pays the vendor their share of what's left when a partly refunded payment is released", async () => {
    db({
      "rpc:claim_milestone_payout": { data: [{ ...milestone, funding_status: "partially_refunded", refunded_cents: 10000 }] },
      payment_plans: { data: plan },
      stripe_accounts: { data: { account_id: "acct_1" } },
    });
    stripeRoutes["POST /v1/transfers"] = () => ({ json: { id: "tr_9", object: "transfer", amount: 23250 } });
    expect(await releaseMilestone(milestone.id)).toEqual({ released: true });
    expect(stripeCalls.find((c) => c.path === "/v1/transfers")!.body.get("amount")).toBe("23250");
  });

  it("records a webhook refund only once, even after the admin button already did", async () => {
    // The button moved refunded_cents to 10000; the matching webhook sees nothing new.
    db({ payment_milestones: { data: { id: milestone.id, plan_id: "plan-1", refunded_cents: 10000 } } });
    await handleChargeRefunded({ id: "ch_1", object: "charge", amount: 35000, amount_refunded: 10000 } as never);
    // Only a status catch-up (applies if the button's last write didn't land); no event, no email.
    expect(current.writes.map((w) => w.payload)).toEqual([{ funding_status: "partially_refunded" }]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("doesn't flag Evntly's own partial reversal as a dashboard reversal", async () => {
    db({ payment_milestones: { data: { id: milestone.id, plan_id: "plan-1", payout_status: "paid", transfer_id: "tr_1", reversed_cents: 9300 } } });
    await handleTransfer({ id: "tr_1", amount: 32550, amount_reversed: 9300, reversed: false, metadata: { milestone_id: milestone.id } } as never);
    expect(recordError).not.toHaveBeenCalled();
  });
});

describe("reconcileWithStripe", () => {
  const row = { ...milestone, funding_status: "funded", payout_status: "paid", payment_intent_id: "pi_1", transfer_id: "tr_1", payout_cents: 32550, refunded_cents: 0, reversed_cents: 0, work_status: "approved" };
  const pi = (charge: object, status = "succeeded") =>
    (stripeRoutes["GET /v1/payment_intents/pi_1"] = () => ({ json: { id: "pi_1", object: "payment_intent", status, latest_charge: { id: "ch_1", object: "charge", amount_refunded: 0, disputed: false, ...charge } } }));
  const transfer = (t: object = {}) => (stripeRoutes["GET /v1/transfers/tr_1"] = () => ({ json: { id: "tr_1", object: "transfer", amount: 32550, amount_reversed: 0, ...t } }));

  it("reports nothing when Evntly and Stripe agree, and changes nothing", async () => {
    db({ payment_milestones: { data: [row] }, payment_plans: { data: [plan] } });
    pi({});
    transfer();
    expect(await reconcileWithStripe()).toEqual({ checked: 1, mismatches: [] });
    expect(current.writes).toHaveLength(0);
    expect(stripeCalls.every((c) => c.method === "GET")).toBe(true);
  });

  it("finds refunds, disputes and reversals Evntly didn't record", async () => {
    db({ payment_milestones: { data: [row] }, payment_plans: { data: [plan] } });
    pi({ amount_refunded: 5000, disputed: true });
    transfer({ amount_reversed: 1000 });
    const { mismatches } = await reconcileWithStripe();
    expect(mismatches.map((m) => m.issue)).toEqual([
      "Refunded amounts differ",
      "Disputed with the bank but not marked disputed",
      "Amount taken back from the vendor differs",
    ]);
    expect(mismatches[0]).toMatchObject({ evntly: "$0", stripe: "$50", bookingId: "b-1" });
  });

  it("finds a payment Stripe never completed but Evntly calls paid", async () => {
    db({ payment_milestones: { data: [{ ...row, transfer_id: null, payout_status: "not_started" }] }, payment_plans: { data: [plan] } });
    pi({}, "requires_payment_method");
    const { mismatches } = await reconcileWithStripe();
    expect(mismatches.map((m) => m.issue)).toEqual(["Recorded as paid but Stripe disagrees"]);
  });
});

describe("launch offer ($50 off, Evntly tops up the vendor by bank)", () => {
  const settingsOn = {
    app_settings: { data: [{ key: "payments_enabled", value: "true" }] },
    "app_settings?key": { data: { value: "true" } },
    "rpc:launch_offer_taken": { data: 3 },
  };
  const payable = (overrides: object = {}) => ({
    ...settingsOn,
    payment_milestones: { data: { ...milestone, kind: "deposit", funding_status: "unfunded", checkout_session_id: null, discount_cents: 0, ...overrides } },
    payment_plans: { data: plan },
    stripe_accounts: { data: { transfers_active: true } },
    bookings: { data: { id: "b-1", provider_name: "Lens & Light", event_date: "2027-07-10" } },
    stripe_customers: { data: { customer_id: "cus_saved" } },
  });
  const openCheckout = () => {
    stripeRoutes["GET /v1/customers/cus_saved"] = () => ({ json: { id: "cus_saved", object: "customer" } });
    stripeRoutes["POST /v1/checkout/sessions"] = () => ({ json: { id: "cs_new", object: "checkout.session", client_secret: "sec" } });
  };
  const sessionBody = () => stripeCalls.find((c) => c.method === "POST" && c.path === "/v1/checkout/sessions")!.body;
  const claimArgs = () => (current.client.rpc as unknown as { mock: { calls: unknown[][] } }).mock.calls.find((c) => c[0] === "claim_launch_offer")?.[1];

  it("charges $50 less when a place is reserved", async () => {
    db({ ...payable(), "rpc:claim_launch_offer": { data: 5000 } });
    openCheckout();
    expect(await createMilestoneCheckout(milestone.id, "cust-1")).toEqual({ clientSecret: "sec", discountCents: 5000, discountLabel: "Evntly launch offer" });
    expect(claimArgs()).toMatchObject({ p_milestone_id: milestone.id, p_amount_cents: 5000, p_cap: 5 });
    const body = sessionBody();
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("30000");
    expect(body.get("line_items[0][price_data][product_data][description]")).toMatch(/^\$350 less Evntly's \$50 launch offer\./);
    expect(body.get("metadata[launch_offer_cents]")).toBe("5000");
  });

  it("charges the full price when the places are gone", async () => {
    db({ ...payable(), "rpc:claim_launch_offer": { data: 0 } });
    openCheckout();
    expect(await createMilestoneCheckout(milestone.id, "cust-1")).toEqual({ clientSecret: "sec", discountCents: 0 });
    expect(sessionBody().get("line_items[0][price_data][unit_amount]")).toBe("35000");
  });

  it("asks for no discount while the offer is switched off", async () => {
    db({ ...payable(), "app_settings?key": { data: { value: "false" } }, "rpc:claim_launch_offer": { data: 0 } });
    openCheckout();
    await createMilestoneCheckout(milestone.id, "cust-1");
    expect(claimArgs()).toMatchObject({ p_amount_cents: 0 });
  });

  it("asks for no discount on a payment too small to leave the vendor a Stripe payout", async () => {
    db({ ...payable({ amount_cents: 5300 }), "rpc:claim_launch_offer": { data: 0 } });
    openCheckout();
    await createMilestoneCheckout(milestone.id, "cust-1");
    expect(claimArgs()).toMatchObject({ p_amount_cents: 0 });
  });

  const save20 = { id: "code-1", code: "SAVE20", kind: "fixed", amount_cents: 2000, percent_bps: null, active: true, starts_at: null, expires_at: null, min_total_cents: 0 };
  const checkoutDiscountArgs = () =>
    (current.client.rpc as unknown as { mock: { calls: unknown[][] } }).mock.calls.find((c) => c[0] === "claim_checkout_discount")?.[1];

  it("keeps the launch offer when it saves more than a typed code, and says so", async () => {
    db({ ...payable(), discount_codes: { data: save20 }, "rpc:claim_launch_offer": { data: 5000 } });
    openCheckout();
    const res = await createMilestoneCheckout(milestone.id, "cust-1", { code: "save20" });
    expect(res).toMatchObject({ clientSecret: "sec", discountCents: 5000, discountLabel: "Evntly launch offer" });
    expect(res.codeError).toMatch(/bigger discount/);
    expect(checkoutDiscountArgs()).toBeUndefined();
  });

  it("applies a code out of Evntly's commission when the launch offer is full", async () => {
    db({ ...payable(), "rpc:launch_offer_taken": { data: 5 }, discount_codes: { data: save20 }, "rpc:claim_checkout_discount": { data: 2000 } });
    openCheckout();
    const res = await createMilestoneCheckout(milestone.id, "cust-1", { code: "SAVE20" });
    expect(res).toEqual({ clientSecret: "sec", discountCents: 2000, discountLabel: "Code SAVE20" });
    expect(checkoutDiscountArgs()).toMatchObject({ p_milestone_id: milestone.id, p_kind: "code", p_amount_cents: 2000, p_code_id: "code-1" });
    const body = sessionBody();
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("33000");
    expect(body.get("metadata[discount_kind]")).toBe("code");
    expect(body.get("metadata[discount_code_id]")).toBe("code-1");
    expect(body.get("metadata[launch_offer_cents]")).toBe("0");
  });

  it("holds a code use for two hours past the session's expiry", async () => {
    db({ ...payable(), "rpc:launch_offer_taken": { data: 5 }, discount_codes: { data: save20 }, "rpc:claim_checkout_discount": { data: 2000 } });
    openCheckout();
    await createMilestoneCheckout(milestone.id, "cust-1", { code: "SAVE20" });
    const expiresAt = Number(sessionBody().get("expires_at")) * 1000;
    const until = Date.parse(String((checkoutDiscountArgs() as { p_until: string }).p_until));
    expect(until - expiresAt).toBe(2 * 60 * 60 * 1000);
  });

  it("caps a code at Evntly's commission on the payment", async () => {
    db({
      ...payable(),
      "rpc:launch_offer_taken": { data: 5 },
      discount_codes: { data: { ...save20, amount_cents: 10_000 } },
      "rpc:claim_checkout_discount": { data: 2450 },
    });
    openCheckout();
    await createMilestoneCheckout(milestone.id, "cust-1", { code: "SAVE20" });
    // 7% of $350.
    expect(checkoutDiscountArgs()).toMatchObject({ p_amount_cents: 2450 });
  });

  it("explains a code it doesn't know, and still opens the payment", async () => {
    db({ ...payable(), "rpc:launch_offer_taken": { data: 5 }, discount_codes: { data: null }, "rpc:claim_launch_offer": { data: 0 } });
    openCheckout();
    const res = await createMilestoneCheckout(milestone.id, "cust-1", { code: "NOPE" });
    expect(res).toMatchObject({ clientSecret: "sec", discountCents: 0, codeError: "That code isn't valid. Check it and try again." });
  });

  it("records a code discount with no bank top-up and tells the vendor their payout is unchanged", async () => {
    db({
      payment_milestones: { data: { ...milestone, funding_status: "unfunded", payout_status: "not_started", charge_id: null, discount_cents: 2000, discount_kind: "code", discount_code_id: "code-1" } },
      "payment_milestones:update": { data: { id: milestone.id } },
      payment_plans: { data: plan },
      "rpc:claim_milestone_payout": { data: [] },
    });
    paidIntent({ amount_received: 33000 });
    const res = await confirmCheckoutSession(
      session({
        amount_total: 33000,
        metadata: { milestone_id: milestone.id, plan_id: "plan-1", discount_cents: "2000", discount_kind: "code", discount_code_id: "code-1", launch_offer_cents: "0" },
      }) as never,
      { source: "webhook" }
    );
    expect(res).toMatchObject({ status: "funded", newly: true });
    const funded = current.writes.find((w) => (w.payload as { funding_status?: string })?.funding_status === "funded")!.payload as Record<string, unknown>;
    expect(funded).toMatchObject({ discount_cents: 2000, discount_kind: "code", discount_code_id: "code-1" });
    expect(funded).not.toHaveProperty("vendor_topup_status");
    const mails = notify.mock.calls.map((c) => c[0] as { subject: string; lines: string[] });
    expect(mails.find((n) => n.subject.startsWith("Payment received"))!.lines.join(" ")).toMatch(/payout is unchanged/);
  });

  it("rejects a code discount bigger than Evntly's commission", async () => {
    db({ payment_milestones: { data: { ...milestone, funding_status: "unfunded", charge_id: null } }, payment_plans: { data: plan } });
    const res = await confirmCheckoutSession(
      session({ amount_total: 30000, metadata: { milestone_id: milestone.id, plan_id: "plan-1", discount_cents: "5000", discount_kind: "credit" } }) as never,
      { source: "webhook" }
    );
    expect(res).toMatchObject({ status: "rejected", reason: "amount_mismatch" });
  });

  const discounted = { ...milestone, funding_status: "unfunded", payout_status: "not_started", charge_id: null, discount_cents: 5000 };

  it("records a discounted payment and notes what Evntly owes the vendor", async () => {
    db({
      payment_milestones: { data: discounted },
      "payment_milestones:update": { data: { id: milestone.id } },
      payment_plans: { data: plan },
      "rpc:claim_milestone_payout": { data: [] },
    });
    paidIntent({ amount_received: 30000 });
    const res = await confirmCheckoutSession(session({ amount_total: 30000 }) as never, { source: "webhook" });
    expect(res).toMatchObject({ status: "funded", newly: true });
    expect(current.writes).toContainEqual(
      expect.objectContaining({ payload: expect.objectContaining({ funding_status: "funded", vendor_topup_status: "owed" }) })
    );
    const mails = notify.mock.calls.map((c) => c[0] as { subject: string; lines: string[] });
    expect(mails.find((n) => n.subject.startsWith("Payment confirmed"))!.lines[0]).toBe(
      `We've received $300 for "Event night": $350 less Evntly's $50 launch offer.`
    );
    expect(mails.find((n) => n.subject.startsWith("Payment received"))!.lines.join(" ")).toMatch(/your price stays the same/);
  });

  it("trusts the discount the session was opened with, even if the reservation changed since", async () => {
    db({
      payment_milestones: { data: { ...discounted, discount_cents: 0 } },
      "payment_milestones:update": { data: { id: milestone.id } },
      payment_plans: { data: plan },
      "rpc:claim_milestone_payout": { data: [] },
    });
    paidIntent({ amount_received: 30000 });
    const res = await confirmCheckoutSession(
      session({ amount_total: 30000, metadata: { milestone_id: milestone.id, plan_id: "plan-1", launch_offer_cents: "5000" } }) as never,
      { source: "webhook" }
    );
    expect(res).toMatchObject({ status: "funded", newly: true });
    expect(current.writes).toContainEqual(
      expect.objectContaining({ payload: expect.objectContaining({ funding_status: "funded", discount_cents: 5000, vendor_topup_status: "owed" }) })
    );
  });

  it("rejects a session claiming a discount that isn't the offer", async () => {
    db({ payment_milestones: { data: discounted }, payment_plans: { data: plan } });
    const res = await confirmCheckoutSession(
      session({ amount_total: 25000, metadata: { milestone_id: milestone.id, plan_id: "plan-1", launch_offer_cents: "10000" } }) as never,
      { source: "webhook" }
    );
    expect(res).toMatchObject({ status: "rejected", reason: "amount_mismatch" });
  });

  it("records a session paid moment ago instead of opening a second payment", async () => {
    db({ ...payable({ checkout_session_id: "cs_1", discount_cents: 5000 }), "payment_milestones:update": { data: null }, "rpc:claim_milestone_payout": { data: [] } });
    stripeRoutes["GET /v1/checkout/sessions/cs_1"] = () => ({ json: session({ amount_total: 30000 }) });
    paidIntent({ amount_received: 30000 });
    const res = await createMilestoneCheckout(milestone.id, "cust-1");
    expect(res.error).toMatch(/already been made/);
    expect(stripeCalls.some((c) => c.method === "POST" && c.path === "/v1/checkout/sessions")).toBe(false);
    expect(claimArgs()).toBeUndefined();
  });

  it("rejects a full-price payment for a milestone reserved at $50 off", async () => {
    db({ payment_milestones: { data: discounted }, payment_plans: { data: plan } });
    const res = await confirmCheckoutSession(session({ amount_total: 35000 }) as never, { source: "webhook" });
    expect(res).toMatchObject({ status: "rejected", reason: "amount_mismatch" });
  });

  it("pays the vendor their share less the $50 through Stripe", async () => {
    db({
      "rpc:claim_milestone_payout": { data: [{ ...milestone, discount_cents: 5000, refunded_cents: 0 }] },
      payment_plans: { data: plan },
      stripe_accounts: { data: { account_id: "acct_vendor" } },
      payment_milestones: { data: [] },
    });
    stripeRoutes["POST /v1/transfers"] = (b) => ({ json: { id: "tr_1", object: "transfer", amount: Number(b.get("amount")) } });
    expect(await releaseMilestone(milestone.id)).toEqual({ released: true });
    // 35000 - 7% = 32550, less the 5000 Evntly sends by bank. Never more than the 30000 charged.
    expect(stripeCalls.find((c) => c.path === "/v1/transfers")!.body.get("amount")).toBe("27550");
    const vendorMail = notify.mock.calls.map((c) => c[0] as { subject: string; lines: string[] }).find((n) => n.subject.includes("released"))!;
    expect(vendorMail.lines.join(" ")).toMatch(/send you the other \$50 separately by bank transfer/);
  });

  const paidDiscounted = {
    ...milestone,
    funding_status: "funded",
    payout_status: "paid",
    transfer_id: "tr_1",
    payment_intent_id: "pi_1",
    payout_cents: 27550,
    refunded_cents: 0,
    reversed_cents: 0,
    discount_cents: 5000,
    vendor_topup_status: "owed",
  };

  it("only refunds a discounted payment in full", async () => {
    db({ payment_milestones: { data: paidDiscounted }, payment_plans: { data: plan } });
    const res = await refundMilestone(milestone.id, "Part refund", { amountCents: 10000 });
    expect(res.error).toMatch(/can only be refunded in full \(\$300\)/);
    expect(stripeCalls).toHaveLength(0);
  });

  it("refunds what the customer paid, takes back the whole Stripe payout, and cancels the unpaid top-up", async () => {
    db({
      payment_milestones: { data: paidDiscounted },
      "payment_milestones:update": { data: { ...paidDiscounted, funding_status: "refunded", payout_status: "reversed" } },
      payment_plans: { data: plan },
    });
    stripeRoutes["POST /v1/transfers/tr_1/reversals"] = () => ({ json: { id: "trr_1", object: "transfer_reversal" } });
    stripeRoutes["POST /v1/refunds"] = () => ({ json: { id: "re_1", object: "refund", status: "succeeded", amount: 30000 } });
    expect(await refundMilestone(milestone.id, "Customer cancelled")).toEqual({ refundedCents: 30000 });
    expect(stripeCalls.find((c) => c.path === "/v1/transfers/tr_1/reversals")!.body.get("amount")).toBe("27550");
    expect(stripeCalls.find((c) => c.path === "/v1/refunds")!.body.get("amount")).toBe("30000");
    expect(current.writes).toContainEqual(
      expect.objectContaining({ payload: expect.objectContaining({ funding_status: "refunded", vendor_topup_status: "cancelled" }) })
    );
  });

  it("flags a top-up already sent for recovery when the payment is refunded in Stripe", async () => {
    db({
      payment_milestones: { data: { id: milestone.id, plan_id: "plan-1", refunded_cents: 0, discount_cents: 5000, vendor_topup_status: "paid" } },
      payment_plans: { data: plan },
    });
    await handleChargeRefunded({ id: "ch_1", amount: 30000, amount_refunded: 30000 } as never);
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: { vendor_topup_status: "recover" } }));
  });

  it("puts a launch-offer payment partly refunded in Stripe under needs attention", async () => {
    db({
      payment_milestones: { data: { id: milestone.id, plan_id: "plan-1", refunded_cents: 0, discount_cents: 5000, vendor_topup_status: "owed" } },
      "payment_milestones:update": { data: { ...milestone, funding_status: "partially_refunded", refunded_cents: 10000 } },
      payment_plans: { data: plan },
    });
    await handleChargeRefunded({ id: "ch_1", amount: 30000, amount_refunded: 10000 } as never);
    expect(current.writes).toContainEqual(expect.objectContaining({ payload: { last_error: expect.stringMatching(/partly refunded in Stripe/) } }));
    expect(recordError).toHaveBeenCalled();
  });
});
