import { describe, expect, it } from "vitest";
import { AUTO_RELEASE_AVAILABLE, autoReleaseDecision, isAutoReleaseEnabled, type AutoReleaseCandidate } from "@/lib/payments/auto-release";

// Phase 4 (design only): the auto-release decision, and the locks that keep it off.

const submitted = new Date("2026-12-07T10:00:00Z");
const after = (days: number, hours = 0) => new Date(submitted.getTime() + (days * 24 + hours) * 3600_000);
const base: AutoReleaseCandidate = {
  kind: "milestone",
  work_status: "submitted",
  funding_status: "funded",
  payout_status: "not_started",
  amount_cents: 35000,
  refunded_cents: 0,
  submitted_at: submitted.toISOString(),
  openBookingDispute: false,
  remindersSent: [],
};

describe("auto-release is switched off", () => {
  it("is locked in code", () => {
    expect(AUTO_RELEASE_AVAILABLE).toBe(false);
    expect(isAutoReleaseEnabled("on")).toBe(false);
  });

  it("would also need the setting on, once unlocked", () => {
    expect(isAutoReleaseEnabled(null, true)).toBe(false);
    expect(isAutoReleaseEnabled("off", true)).toBe(false);
    expect(isAutoReleaseEnabled("on", true)).toBe(true);
  });
});

describe("autoReleaseDecision", () => {
  it("does nothing in the first two days", () => {
    expect(autoReleaseDecision(base, after(1, 23)).action).toBe("none");
  });

  it("reminds on day 2 and day 5, once each, then releases on day 7", () => {
    expect(autoReleaseDecision(base, after(2))).toEqual({ action: "remind", day: 2, releaseAt: after(7) });
    expect(autoReleaseDecision({ ...base, remindersSent: [2] }, after(3)).action).toBe("none");
    expect(autoReleaseDecision({ ...base, remindersSent: [2] }, after(5))).toMatchObject({ action: "remind", day: 5 });
    expect(autoReleaseDecision({ ...base, remindersSent: [2, 5] }, after(6, 23)).action).toBe("none");
    expect(autoReleaseDecision({ ...base, remindersSent: [2, 5] }, after(7)).action).toBe("release");
  });

  it("sends only the final reminder if the first was missed", () => {
    expect(autoReleaseDecision(base, after(5, 1))).toMatchObject({ action: "remind", day: 5 });
    expect(autoReleaseDecision({ ...base, remindersSent: [5] }, after(5, 2)).action).toBe("none");
  });

  it.each([
    ["a deposit", { kind: "deposit" }],
    ["work the customer sent back", { work_status: "rejected" }],
    ["work already approved", { work_status: "approved" }],
    ["a milestone dispute", { work_status: "disputed" }],
    ["an open booking dispute", { openBookingDispute: true }],
    ["a refund request", { refund_requested_at: after(6).toISOString() }],
    ["an admin hold", { payout_hold_reason: "Checking photos" }],
    ["an unpaid milestone", { funding_status: "unfunded" }],
    ["a fully refunded payment", { funding_status: "refunded", refunded_cents: 35000 }],
    ["a payout already in progress", { payout_status: "processing" }],
    ["a payout already sent", { payout_status: "paid" }],
  ])("never releases %s", (_label, change) => {
    const d = autoReleaseDecision({ ...base, ...change, remindersSent: [2, 5] }, after(30));
    expect(d.action).toBe("none");
  });

  it("releases what's left of a partly refunded payment", () => {
    expect(autoReleaseDecision({ ...base, funding_status: "partially_refunded", refunded_cents: 10000, remindersSent: [2, 5] }, after(7)).action).toBe("release");
  });

  it("ignores a submitted time in the future", () => {
    expect(autoReleaseDecision(base, after(-1)).action).toBe("none");
  });
});
