// Launch offer: $50 off for the first 10 customers who book through Evntly.
//
// The customer pays the payment less the discount. The vendor still gets
// their full price: Stripe pays them what the customer paid (less any
// commission) and Evntly pays them the discount separately by bank
// transfer, because Evntly has no Stripe balance to send it from. Stripe
// can't transfer more than the customer's charge, so the discount can't
// ride on the Stripe payout. See 20261220090000_launch_offer.sql.

import { vendorPayoutAfterRefunds, vendorPayoutCents } from "./money";

export const LAUNCH_OFFER_CENTS = 5000;
export const LAUNCH_OFFER_CAP = 10;
/** Bookings paid before 1 Apr 2027, Sydney time (AEDT, UTC+11). */
export const LAUNCH_OFFER_ENDS_AT = new Date("2027-03-31T13:00:00Z");
/** The smallest Stripe payout we'll send for a discounted payment. */
const MIN_STRIPE_PAYOUT_CENTS = 100;

type Amounts = { amount_cents: number; discount_cents?: number | null; refunded_cents?: number | null };

/** What the customer is (or was) charged for a payment. */
export function chargedCents(m: Amounts) {
  return m.amount_cents - (m.discount_cents ?? 0);
}

/** Whether the offer is open on this date (the admin switch is checked separately). */
export function launchOfferOpen(now: Date) {
  return now.getTime() < LAUNCH_OFFER_ENDS_AT.getTime();
}

/**
 * Whether a payment can carry the discount: the vendor's Stripe payout
 * (their share less the discount Evntly pays them by bank) must still be a
 * real amount.
 */
export function discountFits(amountCents: number, commissionBps: number, discountCents = LAUNCH_OFFER_CENTS) {
  return vendorPayoutCents(amountCents, commissionBps) - discountCents >= MIN_STRIPE_PAYOUT_CENTS;
}

/**
 * What Stripe transfers to the vendor for a payment. A discounted payment is
 * released only unrefunded (its refunds are all-or-nothing), so its payout
 * is the vendor's full share less the discount Evntly pays them separately.
 */
export function stripePayoutCents(m: Amounts, commissionBps: number) {
  const discount = m.discount_cents ?? 0;
  if (discount > 0) return vendorPayoutCents(m.amount_cents, commissionBps) - discount;
  return vendorPayoutAfterRefunds(m.amount_cents, commissionBps, m.refunded_cents ?? 0);
}

/** What happens to the vendor top-up when a discounted payment is refunded in full. */
export function topupAfterFullRefund(status: string | null | undefined): string | null {
  if (status === "owed") return "cancelled";
  if (status === "paid") return "recover";
  return status ?? null;
}
