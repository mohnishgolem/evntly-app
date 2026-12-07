import { describe, expect, it } from "vitest";
import { milestoneStage } from "@/lib/payments/status";
import { vendorAvailability } from "@/lib/payments/payout-timing";

// A partly refunded payment is still paid for what's left; it must never read as unpaid.
describe("partly refunded payments", () => {
  const base = { funding_status: "partially_refunded", payout_status: "not_started" };

  it("shows a partly refunded deposit as paid and held", () => {
    expect(milestoneStage({ ...base, kind: "deposit", work_status: "pending" })).toMatchObject({ label: "Deposit paid" });
  });

  it("shows an approved, partly refunded milestone as releasing, not waiting for payment", () => {
    expect(milestoneStage({ ...base, kind: "milestone", work_status: "approved" }).detail).toBe("Approved — releasing to the vendor.");
  });

  it("tells the vendor the rest is paid and held", () => {
    expect(vendorAvailability({ ...base, kind: "milestone" })).toMatch(/^Paid and held by Evntly\./);
  });
});
