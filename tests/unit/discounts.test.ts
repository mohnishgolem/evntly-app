import { describe, expect, it } from "vitest";
import {
  cappedDiscountCents,
  checkCodeRules,
  codeFaceValueCents,
  commissionCapCents,
  customerDiscountNote,
  discountLabel,
  isToppedUp,
  normalizeCode,
  rankDiscounts,
  vendorDiscountNote,
  CODE_PATTERN,
} from "@/lib/payments/discounts";
import { sessionDiscountOf } from "@/lib/payments/session-discount";
import { stripePayoutCents, LAUNCH_OFFER_CENTS } from "@/lib/payments/launch-offer";
import { vendorPayoutCents } from "@/lib/payments/money";
import { friendShareText, isReferralCode, parseReferralSettings, referralDestination, referralLink } from "@/lib/referrals";

describe("discount codes", () => {
  it("normalizes what customers type", () => {
    expect(normalizeCode(" summer-20 ")).toBe("SUMMER20");
    expect(CODE_PATTERN.test(normalizeCode("ab"))).toBe(false);
    expect(CODE_PATTERN.test(normalizeCode("welcome2027"))).toBe(true);
  });

  it("works out fixed and percent face values", () => {
    expect(codeFaceValueCents({ kind: "fixed", amount_cents: 2000 }, 50_000)).toBe(2000);
    expect(codeFaceValueCents({ kind: "percent", percent_bps: 500 }, 50_000)).toBe(2500);
    // Percent rounds down: never a cent more than the rule.
    expect(codeFaceValueCents({ kind: "percent", percent_bps: 333 }, 10_001)).toBe(333);
    expect(codeFaceValueCents({ kind: "bogus" }, 10_000)).toBe(0);
  });

  it("caps a commission-funded discount at Evntly's commission", () => {
    // 7% of $500 = $35.
    expect(commissionCapCents(50_000, 700)).toBe(3500);
    expect(cappedDiscountCents(5000, 50_000, 700)).toBe(3500);
    expect(cappedDiscountCents(2000, 50_000, 700)).toBe(2000);
    // With no commission there's nothing to give.
    expect(cappedDiscountCents(2000, 50_000, 0)).toBe(0);
    // The vendor's share always still fits in the charge.
    for (const amount of [101, 999, 10_000, 123_457]) {
      const d = cappedDiscountCents(1_000_000, amount, 700);
      expect(amount - d).toBeGreaterThanOrEqual(vendorPayoutCents(amount, 700));
    }
  });

  it("checks dates, the switch and the minimum total", () => {
    const now = new Date("2027-01-10T00:00:00Z");
    const base = { active: true, starts_at: null, expires_at: null, min_total_cents: 30_000 };
    expect(checkCodeRules(base, 30_000, now)).toBeNull();
    expect(checkCodeRules({ ...base, active: false }, 30_000, now)).toBe("inactive");
    expect(checkCodeRules({ ...base, starts_at: "2027-02-01T00:00:00Z" }, 30_000, now)).toBe("not_started");
    expect(checkCodeRules({ ...base, expires_at: "2027-01-10T00:00:00Z" }, 30_000, now)).toBe("expired");
    expect(checkCodeRules(base, 29_999, now)).toBe("min_total");
  });
});

describe("one discount per payment", () => {
  it("tries the biggest saving first", () => {
    const ranked = rankDiscounts([
      { kind: "launch_offer", cents: LAUNCH_OFFER_CENTS },
      { kind: "code", cents: 3500, codeId: "c" },
      { kind: "credit", cents: 0 },
    ]);
    expect(ranked.map((o) => o.kind)).toEqual(["launch_offer", "code"]);
  });

  it("on a tie prefers what costs no bank transfer, and keeps credit for last", () => {
    const ranked = rankDiscounts([
      { kind: "credit", cents: 2000 },
      { kind: "launch_offer", cents: 2000 },
      { kind: "referral", cents: 2000 },
      { kind: "code", cents: 2000, codeId: "c" },
    ]);
    expect(ranked.map((o) => o.kind)).toEqual(["code", "referral", "launch_offer", "credit"]);
  });
});

describe("vendor payouts by discount kind", () => {
  const m = { amount_cents: 50_000, refunded_cents: 0 };
  it("launch offer: the vendor's share less the discount (topped up by bank)", () => {
    expect(stripePayoutCents({ ...m, discount_cents: 5000, discount_kind: "launch_offer" }, 700)).toBe(vendorPayoutCents(50_000, 700) - 5000);
    // Rows from before discount kinds were all the launch offer.
    expect(stripePayoutCents({ ...m, discount_cents: 5000 }, 700)).toBe(vendorPayoutCents(50_000, 700) - 5000);
  });
  it("code, referral and credit: the vendor's full share", () => {
    for (const kind of ["code", "referral", "credit"]) {
      expect(stripePayoutCents({ ...m, discount_cents: 3500, discount_kind: kind }, 700)).toBe(vendorPayoutCents(50_000, 700));
    }
  });
  it("only the launch offer is topped up", () => {
    expect(isToppedUp("launch_offer", 5000)).toBe(true);
    expect(isToppedUp(null, 5000)).toBe(true);
    expect(isToppedUp("code", 3500)).toBe(false);
    expect(isToppedUp("launch_offer", 0)).toBe(false);
  });
});

describe("the discount a checkout session carries", () => {
  const blank = { discount_cents: 0, discount_kind: null, discount_code_id: null };
  it("reads new sessions", () => {
    expect(sessionDiscountOf({ metadata: { discount_cents: "3500", discount_kind: "code", discount_code_id: "abc" } }, blank)).toEqual({
      cents: 3500,
      kind: "code",
      codeId: "abc",
    });
    expect(sessionDiscountOf({ metadata: { discount_cents: "0" } }, blank)).toEqual({ cents: 0, kind: null, codeId: null });
  });
  it("reads sessions opened before discount codes", () => {
    expect(sessionDiscountOf({ metadata: { launch_offer_cents: "5000" } }, blank)).toEqual({ cents: 5000, kind: "launch_offer", codeId: null });
    expect(sessionDiscountOf({ metadata: { launch_offer_cents: "0" } }, blank)).toEqual({ cents: 0, kind: null, codeId: null });
  });
  it("refuses metadata that doesn't add up", () => {
    expect(sessionDiscountOf({ metadata: { discount_cents: "4000", discount_kind: "launch_offer" } }, blank)).toBeNull();
    expect(sessionDiscountOf({ metadata: { discount_cents: "100", discount_kind: "bogus" } }, blank)).toBeNull();
    expect(sessionDiscountOf({ metadata: { discount_cents: "100", discount_kind: "code" } }, blank)).toBeNull();
    expect(sessionDiscountOf({ metadata: { discount_cents: "-1" } }, blank)).toBeNull();
    expect(sessionDiscountOf({ metadata: { discount_cents: "1.5", discount_kind: "credit" } }, blank)).toBeNull();
  });
});

describe("discount wording", () => {
  it("names each kind", () => {
    expect(discountLabel("code", "SUMMER20")).toBe("Code SUMMER20");
    expect(discountLabel("credit")).toBe("Evntly credit");
    expect(discountLabel(null)).toBe("Evntly launch offer");
  });
  it("tells the vendor who pays", () => {
    expect(vendorDiscountNote("launch_offer", 50_000, 5000)).toContain("separately");
    expect(vendorDiscountNote("code", 50_000, 3500)).toContain("payout is unchanged");
    expect(customerDiscountNote("credit", 50_000, 2000)).toBe("You paid $480 with Evntly credit ($20 off)");
  });
});

describe("referral links", () => {
  it("accepts only well-formed codes", () => {
    expect(isReferralCode("a1b2c3d4")).toBe(true);
    expect(isReferralCode("A1B2C3D4")).toBe(false);
    expect(isReferralCode("a1b2c3d")).toBe(false);
    expect(isReferralCode("../admin")).toBe(false);
  });
  it("sends vendors and customers to the right place", () => {
    expect(referralDestination("vendor")).toBe("/become-a-vendor");
    expect(referralDestination(null)).toBe("/explore");
    expect(referralDestination("https://evil.example")).toBe("/explore");
    expect(referralLink("https://evntlyapp.com/", "a1b2c3d4", "vendor")).toBe("https://evntlyapp.com/r/a1b2c3d4?to=vendor");
  });
  it("reads settings with safe defaults", () => {
    expect(parseReferralSettings([])).toEqual({ enabled: false, friendCents: 2000, rewardCents: 2000, minTotalCents: 30_000 });
    const s = parseReferralSettings([
      { key: "referrals_enabled", value: "true" },
      { key: "referral_friend_cents", value: "1500" },
      { key: "referral_reward_cents", value: "-5" },
    ]);
    expect(s).toMatchObject({ enabled: true, friendCents: 1500, rewardCents: 2000 });
    expect(friendShareText(s, "https://x/r/a1b2c3d4")).toContain("$15");
  });
});
