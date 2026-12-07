import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";

// Phase 3: every admin money action is recorded with the admin who did it,
// what it was before and after, and the reason. Only an MFA-verified admin
// can act at all.

const MID = "11111111-1111-4111-8111-111111111111";
let adminSession: { session: { user: { id: string } } | null; admin: boolean; mfa: string };
let adminClient: ReturnType<typeof fakeSupabase>;
const audit = vi.fn();
const refund = vi.fn();
const release = vi.fn();

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true, RATE_LIMIT_ERROR: "slow down" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeSupabase({}).client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminClient.client }));
vi.mock("@/lib/data/user", () => ({ getAdminSession: async () => adminSession }));
vi.mock("@/lib/payments/server", () => ({
  auditPaymentAction: (...args: unknown[]) => audit(...args),
  refundMilestone: (...args: unknown[]) => refund(...args),
  releaseMilestone: (...args: unknown[]) => release(...args),
  getPaymentsStatus: async () => ({ enabled: true, testMode: true, commissionBps: 700 }),
  reconcileWithStripe: vi.fn(async () => ({ checked: 0, mismatches: [] })),
  notifyParty: vi.fn(),
  confirmCheckoutSession: vi.fn(),
  createMilestoneCheckout: vi.fn(),
  ensureConnectedAccount: vi.fn(),
  logPaymentEvent: vi.fn(),
  removeStripeCustomerData: vi.fn(),
  syncConnectedAccount: vi.fn(),
}));

const { adminRefundMilestone, adminRetryPayout, adminSetPaymentsEnabled, adminReconcileWithStripe } = await import("@/lib/actions/payments");

beforeEach(() => {
  adminSession = { session: { user: { id: "admin-1" } }, admin: true, mfa: "ok" };
  adminClient = fakeSupabase({
    results: {
      payment_milestones: { data: { id: MID, plan_id: "plan-1", funding_status: "funded", refunded_cents: 0 } },
      payment_plans: { data: { id: "plan-1", booking_id: "b-1" } },
    },
  });
  audit.mockReset();
  refund.mockReset();
  release.mockReset();
});

describe("admin payment actions", () => {
  it.each([
    ["not an admin", { session: { user: { id: "u-1" } }, admin: false, mfa: "ok" }],
    ["an admin without MFA", { session: { user: { id: "admin-1" } }, admin: true, mfa: "required" }],
  ])("refuse someone who is %s", async (_label, s) => {
    adminSession = s;
    expect(await adminRefundMilestone(MID, "Customer cancelled")).toEqual({ error: "Not authorized." });
    expect(await adminReconcileWithStripe()).toEqual({ error: "Not authorized." });
    expect(refund).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("records a partial refund with the admin, the amount, the reason and before/after", async () => {
    refund.mockResolvedValue({ refundedCents: 10000 });
    expect(await adminRefundMilestone(MID, "Shorter set than booked", 10000)).toEqual({ success: true });
    expect(refund).toHaveBeenCalledWith(MID, "Shorter set than booked", { amountCents: 10000, actorUserId: "admin-1" });
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      "admin-1",
      "partial_refund",
      { table: "payment_milestones", id: MID },
      expect.objectContaining({ funding_status: "funded" }),
      expect.objectContaining({ reason: "Shorter set than booked", requested_cents: 10000, refunded_cents_now: 10000, error: null })
    );
  });

  it("records a refund that failed, with the error", async () => {
    refund.mockResolvedValue({ error: "The refund failed: card closed" });
    expect(await adminRefundMilestone(MID, "Customer cancelled")).toEqual({ error: "The refund failed: card closed" });
    expect(audit).toHaveBeenCalledWith(expect.anything(), "admin-1", "refund", expect.anything(), expect.anything(), expect.objectContaining({ error: "The refund failed: card closed" }));
  });

  it("needs a reason and a sensible amount", async () => {
    expect(await adminRefundMilestone(MID, "no")).toEqual({ error: "Add a reason for the audit log." });
    expect(await adminRefundMilestone(MID, "Customer cancelled", -5)).toEqual({ error: "Enter the amount to refund." });
    expect(await adminRefundMilestone("not-a-uuid", "Customer cancelled")).toEqual({ error: "Payment not found." });
    expect(refund).not.toHaveBeenCalled();
  });

  it("records payout retries and the payments switch", async () => {
    release.mockResolvedValue({ released: true });
    await adminRetryPayout(MID);
    expect(audit).toHaveBeenCalledWith(expect.anything(), "admin-1", "retry_payout", expect.anything(), expect.anything(), expect.objectContaining({ released: true }));
    await adminSetPaymentsEnabled(false);
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      "admin-1",
      "switch_off",
      { table: "app_settings", id: "payments_enabled" },
      null,
      { payments_enabled: false, payment_guard_mode: "log" }
    );
  });
});
