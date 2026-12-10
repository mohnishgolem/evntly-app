import { describe, expect, it } from "vitest";
import {
  LAUNCH_OFFER_CENTS,
  LAUNCH_OFFER_ENDS_AT,
  chargedCents,
  discountFits,
  launchOfferOpen,
  stripePayoutCents,
  topupAfterFullRefund,
} from "@/lib/payments/launch-offer";
import { planRefund, vendorPayoutCents } from "@/lib/payments/money";

describe("launch offer", () => {
  it("charges the customer the price less the discount", () => {
    expect(chargedCents({ amount_cents: 50_000, discount_cents: 5_000 })).toBe(45_000);
    expect(chargedCents({ amount_cents: 50_000 })).toBe(50_000);
  });

  it("closes at midnight Sydney time on 1 Apr 2027", () => {
    expect(launchOfferOpen(new Date("2027-03-31T12:59:59Z"))).toBe(true);
    expect(launchOfferOpen(LAUNCH_OFFER_ENDS_AT)).toBe(false);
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
