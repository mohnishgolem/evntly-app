// Money is integer cents everywhere (AUD). Never floats in the database.

export const CURRENCY = "aud" as const;
export const DEFAULT_COMMISSION_BPS = 700; // 7%

/** Evntly's share of a payment, rounded to the nearest cent. */
export function commissionCents(amountCents: number, commissionBps: number) {
  if (!Number.isInteger(amountCents) || amountCents < 0) throw new Error("Invalid amount");
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 3000) throw new Error("Invalid commission");
  return Math.round((amountCents * commissionBps) / 10_000);
}

/** What the vendor receives for a payment. Stripe's card fee is Evntly's cost. */
export function vendorPayoutCents(amountCents: number, commissionBps: number) {
  return amountCents - commissionCents(amountCents, commissionBps);
}

/**
 * How much of the vendor's payout a refund of `refundedCents` (running
 * total) comes out of. Refunds split in proportion: the vendor gives back
 * their share and Evntly gives back its commission on the refunded part.
 * Worked on running totals so several partial refunds add up exactly to a
 * full one.
 */
export function vendorRefundShare(amountCents: number, commissionBps: number, refundedCents: number) {
  if (!Number.isInteger(refundedCents) || refundedCents < 0 || refundedCents > amountCents) throw new Error("Invalid refund");
  const payout = vendorPayoutCents(amountCents, commissionBps);
  return refundedCents >= amountCents ? payout : Math.round((payout * refundedCents) / amountCents);
}

/** What the vendor is owed for a payment once `refundedCents` of it has gone back to the customer. */
export function vendorPayoutAfterRefunds(amountCents: number, commissionBps: number, refundedCents: number) {
  return vendorPayoutCents(amountCents, commissionBps) - vendorRefundShare(amountCents, commissionBps, refundedCents);
}

/**
 * Splits one refund between the vendor and Evntly, and works out how much of
 * an already-sent payout to take back. `transferredCents` is what was
 * actually sent (less than the full share if part was refunded before
 * release); `reversedCents` is what has already been taken back.
 */
export function planRefund(input: {
  amountCents: number;
  commissionBps: number;
  refundedCents: number;
  refundCents: number;
  transferredCents: number | null;
  reversedCents: number;
}) {
  const { amountCents, commissionBps, refundedCents, refundCents, transferredCents, reversedCents } = input;
  if (!Number.isInteger(refundCents) || refundCents <= 0) throw new Error("Invalid refund");
  if (refundedCents + refundCents > amountCents) throw new Error("Refund is more than what's left");
  const after = refundedCents + refundCents;
  const vendorCents = vendorRefundShare(amountCents, commissionBps, after) - vendorRefundShare(amountCents, commissionBps, refundedCents);
  let reverseCents = 0;
  if (transferredCents != null) {
    // What the vendor should have borne in total, less what they bore by
    // being paid less at release, less what's already been taken back.
    const fullPayout = vendorPayoutCents(amountCents, commissionBps);
    const boreAtRelease = fullPayout - transferredCents;
    const target = vendorRefundShare(amountCents, commissionBps, after) - boreAtRelease - reversedCents;
    reverseCents = Math.min(Math.max(target, 0), transferredCents - reversedCents);
  }
  return { vendorCents, commissionCents: refundCents - vendorCents, reverseCents, full: after === amountCents };
}

/**
 * What the vendor receives across a plan's payments. Each payment is paid
 * out (and its commission rounded) on its own, so this can differ by a cent
 * or two from vendorPayoutCents of the plan's total.
 */
export function planPayoutCents(amountsCents: number[], commissionBps: number) {
  return amountsCents.reduce((sum, cents) => sum + vendorPayoutCents(cents, commissionBps), 0);
}

/** "$1,234.50" — whole dollars drop the cents. */
export function formatAud(cents: number) {
  const dollars = cents / 100;
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

/**
 * "$1,000" / "$1,234.50" from a dollar amount (quotes, rates and booking
 * totals are stored in dollars; numeric columns can arrive as strings).
 */
export function formatAudDollars(amount: number | string | null | undefined) {
  if (amount == null || amount === "") return "";
  const n = Number(amount);
  return Number.isFinite(n) ? formatAud(Math.round(n * 100)) : "";
}

/** Parses "1,234.5" / "$1234" into cents; null when not a positive amount. */
export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  return cents > 0 ? cents : null;
}

/** Splits a total into a deposit + equal milestones that sum exactly. */
export function suggestSplit(totalCents: number, depositPercent: number, milestoneCount: number) {
  const deposit = depositPercent > 0 ? Math.round((totalCents * depositPercent) / 100) : 0;
  const rest = totalCents - deposit;
  const each = Math.floor(rest / milestoneCount);
  const amounts = Array.from({ length: milestoneCount }, (_, i) =>
    i === milestoneCount - 1 ? rest - each * (milestoneCount - 1) : each
  );
  return { deposit, milestones: amounts };
}
