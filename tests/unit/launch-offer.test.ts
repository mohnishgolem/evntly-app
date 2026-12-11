import { describe, expect, it } from "vitest";
import {
  LAUNCH_OFFER_CAP,
  LAUNCH_OFFER_CENTS,
  LAUNCH_OFFER_ENDS_AT,
  LAUNCH_OFFER_MIN_TOTAL_CENTS,
  chargedCents,
  discountFits,
  isSelfBooking,
  launchOfferEligible,
  launchOfferOpen,
  launchOfferPlacesLeft,
  launchOfferTeaser,
  meetsMinimumTotal,
  stripePayoutCents,
  topupAfterFullRefund,
} from "@/lib/payments/launch-offer";
import { planRefund, vendorPayoutCents } from "@/lib/payments/money";

describe("launch offer", () => {
  it("charges the customer the price less the discount", () => {
    expect(chargedCents({ amount_cents: 50_000, discount_cents: 5_000 })).toBe(45_000);
    expect(chargedCents({ amount_cents: 50_000 })).toBe(50_000);
  });

  it("closes at midnight Sydney time on 1 Feb 2027", () => {
    expect(LAUNCH_OFFER_ENDS_AT.toISOString()).toBe("2027-01-31T13:00:00.000Z");
    expect(launchOfferOpen(new Date("2027-01-31T12:59:59Z"))).toBe(true);
    expect(launchOfferOpen(LAUNCH_OFFER_ENDS_AT)).toBe(false);
    expect(launchOfferOpen(new Date("2027-03-01T00:00:00Z"))).toBe(false);
    // 1 Feb 2027 in Sydney is the first day it no longer applies.
    expect(LAUNCH_OFFER_ENDS_AT.toLocaleDateString("en-AU", { timeZone: "Australia/Sydney" })).toBe("01/02/2027");
  });

  it("is capped at 5 bookings ($250 budget)", () => {
    expect(LAUNCH_OFFER_CAP).toBe(5);
    expect(LAUNCH_OFFER_CAP * LAUNCH_OFFER_CENTS).toBe(25_000);
  });

  it("needs a booking total of at least $300, not just the payment", () => {
    expect(LAUNCH_OFFER_MIN_TOTAL_CENTS).toBe(30_000);
    expect(meetsMinimumTotal(29_999)).toBe(false);
    expect(meetsMinimumTotal(30_000)).toBe(true);
    const base = { milestoneAmountCents: 10_000, commissionBps: 700, customerUserId: "c", vendorUserIds: ["v"] };
    // A $100 deposit on a $1,000 booking qualifies; a $250 booking paid in full doesn't.
    expect(launchOfferEligible({ ...base, planTotalCents: 100_000 })).toBe(true);
    expect(launchOfferEligible({ ...base, planTotalCents: 25_000, milestoneAmountCents: 25_000 })).toBe(false);
    // The payment itself must still leave a Stripe payout.
    expect(launchOfferEligible({ ...base, planTotalCents: 100_000, milestoneAmountCents: 5_300 })).toBe(false);
  });

  it("refuses the discount when a vendor books their own listing", () => {
    expect(isSelfBooking("u1", ["u1", null])).toBe(true);
    expect(isSelfBooking("u1", [null, "u1"])).toBe(true);
    expect(isSelfBooking("u1", ["u2", null, undefined])).toBe(false);
    expect(isSelfBooking(null, [null])).toBe(false);
    const base = { planTotalCents: 100_000, milestoneAmountCents: 50_000, commissionBps: 700 };
    expect(launchOfferEligible({ ...base, customerUserId: "u1", vendorUserIds: ["u2", "u1"] })).toBe(false);
    expect(launchOfferEligible({ ...base, customerUserId: "u1", vendorUserIds: ["u2", "u2"] })).toBe(true);
  });

  it("shows places left only while the offer is open", () => {
    const open = new Date("2026-12-20T00:00:00Z");
    expect(launchOfferPlacesLeft({ enabled: true, taken: 2 }, open)).toBe(3);
    expect(launchOfferPlacesLeft({ enabled: true, taken: 5 }, open)).toBe(0);
    expect(launchOfferPlacesLeft({ enabled: true, taken: 9 }, open)).toBe(0);
    expect(launchOfferPlacesLeft({ enabled: false, taken: 0 }, open)).toBe(0);
    expect(launchOfferPlacesLeft({ enabled: true, taken: 0 }, LAUNCH_OFFER_ENDS_AT)).toBe(0);
  });

  it("words the teaser line", () => {
    expect(launchOfferTeaser(3)).toBe("$50 off your first booking of $300 or more through Evntly · 3 of 5 left");
    expect(launchOfferTeaser(0)).toBeNull();
  });

  it("only fits payments big enough to leave a Stripe payout", () => {
    expect(discountFits(5_000, 0)).toBe(false);
    expect(discountFits(5_099, 0)).toBe(false);
    expect(discountFits(5_100, 0)).toBe(true);
    // With 7% commission the vendor's share of $53 is $49.29: too little.
    expect(discountFits(5_300, 700)).toBe(false);
    expect(discountFits(6_000, 700)).toBe(true);
  });

  it("never transfers more than the customer paid", () => {
    for (const bps of [0, 700, 3000]) {
      for (const amount of [5_100, 7_500, 50_000, 129_700]) {
        if (!discountFits(amount, bps)) continue;
        const m = { amount_cents: amount, discount_cents: LAUNCH_OFFER_CENTS, refunded_cents: 0 };
        const payout = stripePayoutCents(m, bps);
        expect(payout).toBeLessThanOrEqual(chargedCents(m));
        // Stripe payout + Evntly's bank top-up = the vendor's full share.
        expect(payout + LAUNCH_OFFER_CENTS).toBe(vendorPayoutCents(amount, bps));
      }
    }
  });

  it("pays undiscounted payments as before", () => {
    expect(stripePayoutCents({ amount_cents: 10_000, refunded_cents: 2_000 }, 700)).toBe(7_440);
  });

  it("takes back the whole Stripe payout on a full refund after release", () => {
    for (const bps of [0, 700]) {
      const m = { amount_cents: 50_000, discount_cents: LAUNCH_OFFER_CENTS };
      const transferred = stripePayoutCents(m, bps);
      const split = planRefund({
        amountCents: chargedCents(m),
        commissionBps: bps,
        refundedCents: 0,
        refundCents: chargedCents(m),
        transferredCents: transferred,
        reversedCents: 0,
      });
      expect(split.full).toBe(true);
      expect(split.reverseCents).toBe(transferred);
    }
  });

  it("cancels an unpaid top-up and asks for a paid one back", () => {
    expect(topupAfterFullRefund("owed")).toBe("cancelled");
    expect(topupAfterFullRefund("paid")).toBe("recover");
    expect(topupAfterFullRefund(null)).toBe(null);
  });
});
