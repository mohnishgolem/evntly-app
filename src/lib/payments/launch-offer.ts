// Launch offer: $50 off for the first 5 customers who book through Evntly,
// on bookings of $300 or more paid before 1 Feb 2027 (Sydney time), and
// never on a vendor's booking of their own listing.
//
// The customer pays the payment less the discount. The vendor still gets
// their full price: Stripe pays them what the customer paid (less any
// commission) and Evntly pays them the discount separately by bank
// transfer, because Evntly has no Stripe balance to send it from. Stripe
// can't transfer more than the customer's charge, so the discount can't
// ride on the Stripe payout. See 20261220090000_launch_offer.sql; the
// pilot terms (cap, end date, minimum total, self-booking) are enforced in
// claim_launch_offer by 20261221090000_launch_offer_pilot_terms.sql.

import { isToppedUp } from "./discounts";
import { formatAud, vendorPayoutAfterRefunds, vendorPayoutCents } from "./money";

export const LAUNCH_OFFER_CENTS = 5000;
/** Sai's $250 budget: 5 × $50. The database also refuses more than 5. */
export const LAUNCH_OFFER_CAP = 5;
/** Bookings paid before 1 Feb 2027, Sydney time (AEDT, UTC+11). */
export const LAUNCH_OFFER_ENDS_AT = new Date("2027-01-31T13:00:00Z");
/** The booking's total (all its payments, not one deposit) must be at least $300. */
export const LAUNCH_OFFER_MIN_TOTAL_CENTS = 30_000;
/** The smallest Stripe payout we'll send for a discounted payment. */
const MIN_STRIPE_PAYOUT_CENTS = 100;

/** Whether a booking's total (payment_plans.total_cents) is big enough for the offer. */
export function meetsMinimumTotal(planTotalCents: number) {
  return planTotalCents >= LAUNCH_OFFER_MIN_TOTAL_CENTS;
}

/**
 * Whether the paying customer is the vendor: the plan's vendor, or the
 * owner of the listing being booked. Vendors can't take the offer on their
 * own listing.
 */
export function isSelfBooking(customerUserId: string | null | undefined, vendorUserIds: (string | null | undefined)[]) {
  return !!customerUserId && vendorUserIds.some((id) => id === customerUserId);
}

/**
 * Whether one payment of a booking can carry the discount on the offer's
 * own terms. The admin switch, end date, cap and one-per-customer rule are
 * checked separately (the last two under a lock in claim_launch_offer).
 */
export function launchOfferEligible(p: {
  planTotalCents: number;
  milestoneAmountCents: number;
  commissionBps: number;
  customerUserId: string | null | undefined;
  vendorUserIds: (string | null | undefined)[];
}) {
  return (
    meetsMinimumTotal(p.planTotalCents) &&
    discountFits(p.milestoneAmountCents, p.commissionBps) &&
    !isSelfBooking(p.customerUserId, p.vendorUserIds)
  );
}

/** Places still free for customers to see: 0 once switched off, past the end date or full. */
export function launchOfferPlacesLeft(status: { enabled: boolean; taken: number }, now: Date) {
  if (!status.enabled || !launchOfferOpen(now)) return 0;
  return Math.max(0, LAUNCH_OFFER_CAP - status.taken);
}

/** The one quiet line customers see before paying, or null when no place is left. */
export function launchOfferTeaser(placesLeft: number) {
  if (placesLeft <= 0) return null;
  return `${formatAud(LAUNCH_OFFER_CENTS)} off your first booking of ${formatAud(LAUNCH_OFFER_MIN_TOTAL_CENTS)} or more through Evntly · ${placesLeft} of ${LAUNCH_OFFER_CAP} left`;
}

type Amounts = { amount_cents: number; discount_cents?: number | null; discount_kind?: string | null; refunded_cents?: number | null };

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
 * is the vendor's full share, less the discount when it's the launch offer
 * (which Evntly pays them separately by bank).
 */
export function stripePayoutCents(m: Amounts, commissionBps: number) {
  const discount = m.discount_cents ?? 0;
  // A code, referral or credit discount comes out of Evntly's commission:
  // the vendor's full share still fits in the customer's charge.
  if (discount > 0 && !isToppedUp(m.discount_kind, discount)) return vendorPayoutCents(m.amount_cents, commissionBps);
  if (discount > 0) return vendorPayoutCents(m.amount_cents, commissionBps) - discount;
  return vendorPayoutAfterRefunds(m.amount_cents, commissionBps, m.refunded_cents ?? 0);
}

/** What happens to the vendor top-up when a discounted payment is refunded in full. */
export function topupAfterFullRefund(status: string | null | undefined): string | null {
  if (status === "owed") return "cancelled";
  if (status === "paid") return "recover";
  return status ?? null;
}
