import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Real-Postgres concurrency tests for payment confirmation and refunds.
// Runs the actual server code (supabase-js → PostgREST → Postgres) against
// the local QA Supabase stack; only Stripe's network is faked. Opt-in:
//   PAYMENTS_PG_E2E=1 LOCAL_SUPABASE_URL=http://127.0.0.1:54321 \
//   LOCAL_JWT_SECRET=<GOTRUE_JWT_SECRET of the local stack> npx vitest run tests/unit/payments-race.pg.test.ts
// It creates its own booking, plan and milestones and deletes them after.

const enabled = process.env.PAYMENTS_PG_E2E === "1" && !!process.env.LOCAL_JWT_SECRET;
const DB_CONTAINER = process.env.LOCAL_DB_CONTAINER ?? "supabase_db_evntly-qa";

function serviceJwt(secret: string) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ role: "service_role", iss: "supabase", exp: Math.floor(Date.now() / 1000) + 3600 });
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
const psql = (sql: string) => execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-tA"], { input: sql }).toString().trim();

// ── Fakes: Stripe network, email, error reports ─────────────────────────
type Call = { method: string; path: string; body: URLSearchParams };
let calls: Call[] = [];
let routes: Partial<Record<string, (b: URLSearchParams) => unknown>> = {};
const jitter = () => new Promise((r) => setTimeout(r, Math.random() * 25));
const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input.toString());
  const method = init?.method ?? "GET";
  const body = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
  calls.push({ method, path: url.pathname, body });
  await jitter();
  const route = routes[`${method} ${url.pathname}`];
  const json = route ? route(body) : { error: { message: "no route", type: "invalid_request_error" } };
  return new Response(JSON.stringify(json), { status: route ? 200 : 404, headers: { "content-type": "application/json", "request-id": "req_t" } });
}) as typeof fetch;

const notify = vi.fn();
const recordError = vi.fn();
vi.mock("@/lib/email", () => ({ notify: (n: unknown) => notify(n), formatEventDate: (d: string) => d }));
vi.mock("@/lib/error-report", () => ({ recordError: (r: unknown) => recordError(r) }));

const ids = { booking: `race-${randomUUID().slice(0, 8)}`, plan: randomUUID(), m1: randomUUID(), m2: randomUUID(), m3: randomUUID() };
let vendor = "";
let customer = "";

describe.skipIf(!enabled)("payments against real Postgres (local QA stack)", () => {
  let server: typeof import("@/lib/payments/server");

  beforeAll(async () => {
    const { setStripeForTesting } = await import("@/lib/payments/stripe");
    setStripeForTesting(new Stripe("sk_test_fake", { httpClient: Stripe.createFetchHttpClient(fakeFetch), maxNetworkRetries: 0 }));
    process.env.STRIPE_SECRET_KEY = "sk_test_fake";
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = serviceJwt(process.env.LOCAL_JWT_SECRET!);
    server = await import("@/lib/payments/server");

    // A copy of an existing local booking, with its own plan and three payments.
    const row = psql(
      `select b.provider_owner_user_id || ' ' || b.client_user_id from public.bookings b
         join public.stripe_accounts a on a.user_id = b.provider_owner_user_id and a.transfers_active limit 1`
    );
    [vendor, customer] = row.split(" ");
    psql(`
      do $$ declare cols text; begin
        select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns
          where table_schema = 'public' and table_name = 'bookings' and is_generated = 'NEVER';
        execute format('insert into public.bookings (%1$s) select %1$s from jsonb_populate_record(null::public.bookings,
            (select to_jsonb(b) || jsonb_build_object(''id'', %2$L, ''status'', ''confirmed'', ''event_date'', ''2031-03-03'')
               from public.bookings b where provider_owner_user_id = %3$L and client_user_id = %4$L limit 1))',
          cols, '${ids.booking}', '${vendor}', '${customer}');
      end $$;
      insert into public.payment_plans (id, booking_id, vendor_user_id, customer_user_id, plan_type, total_cents, status, commission_bps)
        values ('${ids.plan}', '${ids.booking}', '${vendor}', '${customer}', 'milestones', 105000, 'active', 700);
      insert into public.payment_milestones (id, plan_id, position, kind, name, amount_cents, work_status, funding_status, checkout_session_id)
        values ('${ids.m1}', '${ids.plan}', 1, 'milestone', 'Race payment', 35000, 'approved', 'unfunded', 'cs_race_1'),
               ('${ids.m2}', '${ids.plan}', 2, 'milestone', 'Refund race', 35000, 'approved', 'unfunded', null),
               ('${ids.m3}', '${ids.plan}', 3, 'milestone', 'Crash case', 35000, 'approved', 'unfunded', null);
    `);
  });

  afterAll(() => {
    if (!enabled) return;
    psql(`delete from public.payment_plans where id = '${ids.plan}'; delete from public.bookings where id = '${ids.booking}';`);
  });

  beforeEach(() => {
    calls = [];
    routes = {};
    notify.mockReset();
    recordError.mockReset();
  });

  it("webhook, browser and sweep confirming at once: one payment, one transfer, each email once", async () => {
    const session = {
      id: "cs_race_1",
      object: "checkout.session",
      status: "complete",
      mode: "payment",
      payment_status: "paid",
      amount_total: 35000,
      currency: "aud",
      payment_intent: "pi_race_1",
      metadata: { milestone_id: ids.m1, plan_id: ids.plan },
    };
    routes["GET /v1/checkout/sessions/cs_race_1"] = () => session;
    routes["GET /v1/payment_intents/pi_race_1"] = () => ({
      id: "pi_race_1",
      object: "payment_intent",
      status: "succeeded",
      amount_received: 35000,
      currency: "aud",
      latest_charge: { id: "ch_race_1", object: "charge", receipt_url: "https://pay.stripe.com/receipts/x" },
      metadata: { milestone_id: ids.m1 },
    });
    routes["POST /v1/transfers"] = (b) => ({ id: "tr_race_1", object: "transfer", amount: Number(b.get("amount")) });

    const runs = [
      ...Array.from({ length: 4 }, () => server.confirmCheckoutSession(session as never, { source: "webhook" })),
      ...Array.from({ length: 4 }, () => server.confirmCheckoutSession("cs_race_1", { source: "browser", customerUserId: customer })),
      ...Array.from({ length: 4 }, () => server.confirmCheckoutSession("cs_race_1", { source: "reconcile" })),
    ];
    const results = await Promise.all(runs);

    expect(results.filter((r) => r.status === "funded" && "newly" in r && r.newly)).toHaveLength(1);
    expect(results.every((r) => r.status === "funded")).toBe(true);
    expect(calls.filter((c) => c.method === "POST" && c.path === "/v1/transfers")).toHaveLength(1);
    const events = psql(`select string_agg(event, ',' order by id) from public.payment_events where milestone_id = '${ids.m1}'`);
    expect(events).toBe("payment_received,payout_sent");
    const row = psql(`select funding_status || ' ' || payout_status || ' ' || charge_id || ' ' || (webhook_confirmed_at is not null) from public.payment_milestones where id = '${ids.m1}'`);
    expect(row).toBe("funded paid ch_race_1 true");
    const subjects = notify.mock.calls.map((c) => (c[0] as { subject: string }).subject).sort();
    expect(subjects).toEqual(['$325.50 released for "Race payment"', "Payment confirmed: Race payment", "Payment received: Race payment"]);
  });

  it("refunds by two admins at the same moment can't refund or take back more than was paid", async () => {
    psql(`update public.payment_milestones set funding_status = 'funded', payment_intent_id = 'pi_r2', charge_id = 'ch_r2',
            payout_status = 'paid', transfer_id = 'tr_r2', payout_cents = 32550 where id = '${ids.m2}'`);
    let refunded = 0;
    routes["POST /v1/transfers/tr_r2/reversals"] = (b) => ({ id: `trr_${randomUUID()}`, object: "transfer_reversal", amount: Number(b.get("amount")) });
    routes["POST /v1/refunds"] = (b) => {
      refunded += Number(b.get("amount"));
      return { id: `re_${randomUUID()}`, object: "refund", status: "succeeded", amount: Number(b.get("amount")) };
    };
    const [a, b] = await Promise.all([
      server.refundMilestone(ids.m2, "Admin A", { amountCents: 20000, actorUserId: vendor }),
      server.refundMilestone(ids.m2, "Admin B", { amountCents: 20000, actorUserId: vendor }),
    ]);
    const row = psql(`select refunded_cents || ' ' || reversed_cents from public.payment_milestones where id = '${ids.m2}'`);
    const [dbRefunded] = row.split(" ").map(Number);
    // Whatever happens, Evntly's record must match what Stripe was asked to refund,
    // and no more than the payment can ever be refunded.
    expect({ stripeRefunded: refunded, dbRefunded }).toEqual({ stripeRefunded: 20000, dbRefunded: 20000 });
    expect([a, b].filter((r) => r.refundedCents === 20000)).toHaveLength(1);
    expect([a, b].find((r) => r.error)?.error).toMatch(/changed a moment ago/);
    expect(calls.filter((c) => c.path === "/v1/transfers/tr_r2/reversals")).toHaveLength(1);
    expect(row.split(" ")[1]).toBe("18600"); // the vendor's 93% share of $200, taken back once
    expect(psql(`select funding_status from public.payment_milestones where id = '${ids.m2}'`)).toBe("partially_refunded");
    const subjects = notify.mock.calls.map((c) => (c[0] as { subject: string }).subject).sort();
    expect(subjects).toEqual(["Payout reversed: Refund race", "Refund issued: Refund race"]);

    // Then a second, sequential partial refund of the rest, after the payout.
    calls = [];
    notify.mockReset();
    const rest = await server.refundMilestone(ids.m2, "Rest", { amountCents: 15000, actorUserId: vendor });
    expect(rest).toEqual({ refundedCents: 15000 });
    expect(psql(`select funding_status || ' ' || refunded_cents || ' ' || reversed_cents || ' ' || payout_status from public.payment_milestones where id = '${ids.m2}'`))
      .toBe("refunded 35000 32550 reversed");

    // The charge.refunded webhook for what was already recorded changes nothing and sends nothing.
    notify.mockReset();
    await server.handleChargeRefunded({ id: "ch_r2", amount: 35000, amount_refunded: 35000 } as never);
    expect(notify).not.toHaveBeenCalled();
  });

  it("recovers a payment whose payout never started because the process died after recording it", async () => {
    // Recorded as paid (the funded UPDATE landed), then the process died before releaseMilestone.
    psql(`set session_replication_role = replica;
          update public.payment_milestones set funding_status = 'funded', payment_intent_id = 'pi_r3', charge_id = 'ch_r3',
            checkout_session_id = null, funded_at = now() - interval '30 minutes', confirmed_via = 'webhook',
            webhook_confirmed_at = now() - interval '30 minutes', updated_at = now() - interval '30 minutes' where id = '${ids.m3}'`);
    routes["POST /v1/transfers"] = (b) => ({ id: "tr_r3", object: "transfer", amount: Number(b.get("amount")) });
    const res = await server.reconcilePendingPayments();
    expect(res.payout_recovered).toBe(1);
    expect(psql(`select payout_status || ' ' || transfer_id from public.payment_milestones where id = '${ids.m3}'`)).toBe("paid tr_r3");
    expect(notify.mock.calls.map((c) => (c[0] as { subject: string }).subject)).toEqual(['$325.50 released for "Crash case"']);
    // A second sweep finds nothing to do.
    calls = [];
    await server.reconcilePendingPayments();
    expect(calls.filter((c) => c.path === "/v1/transfers")).toHaveLength(0);
  });

  it("finishes a payout that died mid-transfer: records the transfer Stripe made, or marks it failed for retry", async () => {
    const stuck = (id: string) =>
      psql(`set session_replication_role = replica;
            update public.payment_milestones set funding_status = 'funded', payment_intent_id = 'pi_' || left('${id}', 8), charge_id = 'ch_' || left('${id}', 8),
              payout_status = 'processing', transfer_id = null, refunded_cents = 0, reversed_cents = 0, checkout_session_id = null,
              updated_at = now() - interval '30 minutes' where id = '${id}'`);
    // m2 reached Stripe before the crash; m3 never did.
    psql(`update public.payment_plans set status = 'active' where id = '${ids.plan}'`); // earlier tests completed it
    stuck(ids.m2);
    stuck(ids.m3);
    routes["GET /v1/transfers"] = () => ({
      object: "list",
      has_more: false,
      url: "/v1/transfers",
      data: [{ id: "tr_made", object: "transfer", amount: 32550, amount_reversed: 0, reversed: false, metadata: { milestone_id: ids.m2 } }],
    });
    const res = await server.reconcilePendingPayments();
    expect(res).toMatchObject({ payout_reconciled: 1, payout_interrupted: 1 });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0); // no new money moved
    expect(psql(`select payout_status || ' ' || coalesce(transfer_id, '-') from public.payment_milestones where id = '${ids.m2}'`)).toBe("paid tr_made");
    expect(psql(`select payout_status || ' ' || coalesce(transfer_id, '-') from public.payment_milestones where id = '${ids.m3}'`)).toBe("failed -");
    // The admin's Retry then pays it exactly once.
    routes["POST /v1/transfers"] = (b) => ({ id: "tr_retry", object: "transfer", amount: Number(b.get("amount")) });
    const [r1, r2] = await Promise.all([server.releaseMilestone(ids.m3), server.releaseMilestone(ids.m3)]);
    expect([r1.released, r2.released].filter(Boolean)).toHaveLength(1);
    expect(psql(`select payout_status || ' ' || transfer_id from public.payment_milestones where id = '${ids.m3}'`)).toBe("paid tr_retry");
  });
});
