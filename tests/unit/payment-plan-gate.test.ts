import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";
import { addBusinessDays, bankArrivalText, estimatedBankArrival, vendorAvailability } from "@/lib/payments/payout-timing";

// Phase 2: a vendor can only send a payable plan once their payouts are set
// up, so no customer is asked to pay into a dead end. Listings and enquiries
// are untouched; this gate is on the plan proposal alone.

let userClient: ReturnType<typeof fakeSupabase>;
let adminClient: ReturnType<typeof fakeSupabase>;
let paymentsEnabled = true;

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true, RATE_LIMIT_ERROR: "slow down" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => userClient.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminClient.client }));
vi.mock("@/lib/payments/server", () => ({
  getPaymentsStatus: async () => ({ enabled: paymentsEnabled, testMode: true, commissionBps: 700 }),
  notifyParty: vi.fn(),
  confirmCheckoutSession: vi.fn(),
  createMilestoneCheckout: vi.fn(),
  ensureConnectedAccount: vi.fn(),
  logPaymentEvent: vi.fn(),
  refundMilestone: vi.fn(),
  releaseMilestone: vi.fn(),
  removeStripeCustomerData: vi.fn(),
  syncConnectedAccount: vi.fn(),
}));

const { proposePaymentPlan } = await import("@/lib/actions/payments");
const input = {
  bookingId: "b-1",
  planType: "deposit_milestones" as const,
  items: [
    { kind: "deposit" as const, name: "Booking deposit", amountCents: 25000 },
    { kind: "milestone" as const, name: "Final payment", amountCents: 75000, dueDate: "" },
  ],
};

function setup(transfersActive: boolean | null) {
  userClient = fakeSupabase({ user: { id: "vendor-1", email: "v@example.com" }, results: { "rpc:propose_payment_plan": { data: "plan-1" } } });
  adminClient = fakeSupabase({
    results: {
      stripe_accounts: { data: transfersActive === null ? null : { transfers_active: transfersActive } },
      payment_plans: { data: { id: "plan-1", booking_id: "b-1", total_cents: 100000 } },
    },
  });
}

beforeEach(() => {
  paymentsEnabled = true;
});

describe("proposePaymentPlan: payout setup first", () => {
  it.each([
    ["never started payout setup", null],
    ["hasn't finished payout setup", false],
  ])("stops a vendor who %s, before anything is saved", async (_label, active) => {
    setup(active);
    const res = await proposePaymentPlan(input);
    expect(res?.error).toMatch(/Set up payouts before sending a payment plan/);
    expect(userClient.client.rpc).not.toHaveBeenCalled();
  });

  it("lets a vendor with payouts set up send the plan", async () => {
    setup(true);
    expect(await proposePaymentPlan(input)).toEqual({ success: true });
    expect(userClient.client.rpc).toHaveBeenCalledWith("propose_payment_plan", expect.anything());
  });

  it("doesn't gate record-only plans while online payments are off", async () => {
    paymentsEnabled = false;
    setup(null);
    expect(await proposePaymentPlan(input)).toEqual({ success: true });
  });
});

describe("payout timing", () => {
  it("skips weekends", () => {
    // Thu 10 Dec 2026 + 2 business days = Mon 14 Dec.
    expect(addBusinessDays(new Date("2026-12-10T02:00:00Z"), 2).toISOString().slice(0, 10)).toBe("2026-12-14");
    // Fri + 4 = Thu.
    expect(addBusinessDays(new Date("2026-12-11T02:00:00Z"), 4).toISOString().slice(0, 10)).toBe("2026-12-17");
  });

  it("gives a 2–4 business day window after release", () => {
    const { from, to } = estimatedBankArrival(new Date("2026-12-07T02:00:00Z")); // Monday
    expect(from.toISOString().slice(0, 10)).toBe("2026-12-09");
    expect(to.toISOString().slice(0, 10)).toBe("2026-12-11");
    expect(bankArrivalText(new Date("2026-12-07T02:00:00Z"))).toBe("Wed 9 Dec – Fri 11 Dec");
  });

  it("tells the vendor when each payment becomes theirs", () => {
    expect(vendorAvailability({ kind: "deposit", funding_status: "unfunded", payout_status: "not_started" })).toMatch(
      /^Released to you when you confirm the booking, then usually in your bank 2–4 business days later\.$/
    );
    expect(vendorAvailability({ kind: "milestone", funding_status: "funded", payout_status: "not_started" })).toMatch(
      /^Paid and held by Evntly\. Released to you when the customer approves/
    );
    expect(
      vendorAvailability({ kind: "milestone", funding_status: "funded", payout_status: "paid", paid_out_at: "2026-12-07T02:00:00Z" })
    ).toBe("Released. Estimated in your bank Wed 9 Dec – Fri 11 Dec.");
    expect(vendorAvailability({ kind: "milestone", funding_status: "funded", payout_status: "reversed" })).toMatch(/taken back/);
  });
});
