import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Stripe SANDBOX end-to-end: the real payment code against the real Stripe
// test-mode API and the local QA Supabase stack. Opt-in and refuses live keys:
//   STRIPE_SANDBOX_E2E=1 STRIPE_SECRET_KEY=sk_test_… LOCAL_JWT_SECRET=… npx vitest run tests/unit/payments-sandbox.e2e.test.ts
// Needs the qa-pay-e2e booking from the sandbox run (deposit paid and released,
// "QA event day", "QA closed tab" and "QA webhook down" paid and held).
// Moves sandbox money only: refunds, transfers and reversals in test mode.

const key = process.env.STRIPE_SECRET_KEY ?? "";
const enabled = process.env.STRIPE_SANDBOX_E2E === "1" && key.startsWith("sk_test_") && !!process.env.LOCAL_JWT_SECRET;
const DB = process.env.LOCAL_DB_CONTAINER ?? "supabase_db_evntly-qa";
const psql = (sql: string) => execFileSync("docker", ["exec", "-i", DB, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-tA"], { input: sql }).toString().trim();
const row = (id: string) =>
  psql(`select funding_status || ' ' || payout_status || ' ' || refunded_cents || ' ' || reversed_cents || ' ' || coalesce(payout_cents::text, '-')
        from public.payment_milestones where id = '${id}'`);

const ids = {
  eventDay: "e2e00000-0000-4000-8000-0000000000a2", // $400
  closedTab: "e2e00000-0000-4000-8000-0000000000b3", // $100
  webhookDown: "e2e00000-0000-4000-8000-0000000000c4", // $100
};

const notify = vi.fn();
vi.mock("@/lib/email", () => ({ notify: (n: unknown) => notify(n), formatEventDate: (d: string) => d }));
vi.mock("@/lib/error-report", () => ({ recordError: vi.fn() }));

function serviceJwt(secret: string) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ role: "service_role", iss: "supabase", exp: Math.floor(Date.now() / 1000) + 3600 });
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
}
const subjects = () => notify.mock.calls.map((c) => (c[0] as { subject: string }).subject);
// Ready for the sweep: approved, and last touched more than 15 minutes ago.
const approveAndAge = (id: string) =>
  psql(`set session_replication_role = replica;
        update public.payment_milestones set work_status = 'approved', approved_at = now(), updated_at = now() - interval '20 minutes' where id = '${id}'`);

describe.skipIf(!enabled)("payments against the Stripe sandbox", () => {
  let server: typeof import("@/lib/payments/server");
  let stripe: import("stripe").default;

  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = serviceJwt(process.env.LOCAL_JWT_SECRET!);
    server = await import("@/lib/payments/server");
    stripe = (await import("@/lib/payments/stripe")).getStripe()!;
  }, 30_000);

  it("partial refund before payout: refunds the customer, moves nothing from the vendor", async () => {
    notify.mockReset();
    expect(row(ids.closedTab)).toBe("funded not_started 0 0 -");
    expect(await server.refundMilestone(ids.closedTab, "QA partial before payout", { amountCents: 3000 })).toEqual({ refundedCents: 3000 });
    expect(row(ids.closedTab)).toBe("partially_refunded not_started 3000 0 -");
    const pi = psql(`select payment_intent_id from public.payment_milestones where id = '${ids.closedTab}'`);
    const refunds = await stripe.refunds.list({ payment_intent: pi });
    expect(refunds.data.map((r) => [r.amount, r.status])).toEqual([[3000, "succeeded"]]);
    expect(subjects()).toEqual(["Refund issued: QA closed tab", "Payment refunded: QA closed tab"]);
    expect((notify.mock.calls[1][0] as { lines: string[] }).lines.join(" ")).toContain("you'll receive $65.10");
  }, 60_000);

  it("the sweep then releases the vendor's share of what's left (approved, release never started)", async () => {
    notify.mockReset();
    approveAndAge(ids.closedTab);
    const res = await server.reconcilePendingPayments();
    expect(res.payout_recovered).toBeGreaterThanOrEqual(1);
    expect(row(ids.closedTab)).toBe("partially_refunded paid 3000 0 6510");
    const t = await stripe.transfers.retrieve(psql(`select transfer_id from public.payment_milestones where id = '${ids.closedTab}'`));
    expect(t.amount).toBe(6510); // 93% of the $70 left
    expect(subjects()).toContain('$65.10 released for "QA closed tab"');
  }, 60_000);

  it("partial refund after payout: takes back only the vendor's share, then refunds the customer", async () => {
    approveAndAge(ids.eventDay);
    await server.reconcilePendingPayments();
    expect(row(ids.eventDay)).toBe("funded paid 0 0 37200");
    notify.mockReset();
    expect(await server.refundMilestone(ids.eventDay, "QA partial after payout", { amountCents: 10000 })).toEqual({ refundedCents: 10000 });
    expect(row(ids.eventDay)).toBe("partially_refunded paid 10000 9300 37200");
    const t = await stripe.transfers.retrieve(psql(`select transfer_id from public.payment_milestones where id = '${ids.eventDay}'`));
    expect(t.amount_reversed).toBe(9300);
    expect(subjects()).toEqual(["Refund issued: QA event day", "Payout reversed: QA event day"]);
    expect((notify.mock.calls[1][0] as { lines: string[] }).lines.join(" ")).toContain("$93 of what was released to you");
  }, 90_000);

  it("refunding the rest after payout reverses exactly the remaining payout", async () => {
    expect(await server.refundMilestone(ids.eventDay, "QA rest after payout")).toEqual({ refundedCents: 30000 });
    expect(row(ids.eventDay)).toBe("refunded reversed 40000 37200 37200");
    const t = await stripe.transfers.retrieve(psql(`select transfer_id from public.payment_milestones where id = '${ids.eventDay}'`));
    expect([t.amount_reversed, t.reversed]).toEqual([37200, true]);
  }, 60_000);

  it("two refunds at the same moment: one goes through, Stripe refunds once", async () => {
    const [a, b] = await Promise.all([
      server.refundMilestone(ids.webhookDown, "QA admin A", { amountCents: 6000 }),
      server.refundMilestone(ids.webhookDown, "QA admin B", { amountCents: 6000 }),
    ]);
    expect([a, b].filter((r) => r.refundedCents === 6000)).toHaveLength(1);
    const pi = psql(`select payment_intent_id from public.payment_milestones where id = '${ids.webhookDown}'`);
    const refunds = await stripe.refunds.list({ payment_intent: pi });
    expect(refunds.data.reduce((s, r) => s + r.amount, 0)).toBe(6000);
    expect(row(ids.webhookDown)).toBe("partially_refunded not_started 6000 0 -");
  }, 60_000);

  it("Check against Stripe finds no differences for any of these payments", async () => {
    const { mismatches } = await server.reconcileWithStripe();
    const ours = mismatches.filter((m) => m.bookingId === "qa-pay-e2e");
    expect(ours).toEqual([]);
  }, 120_000);
});
