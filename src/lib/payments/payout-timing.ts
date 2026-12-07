// When a vendor's money arrives, in words both sides can trust.
//
// Evntly releases each payment to the vendor's Stripe account (a transfer).
// Stripe then pays it to their bank on the account's payout schedule:
// Australian accounts default to a 2-business-day delay, and the bank takes
// up to a day more. Public holidays and Stripe's risk holds can add time, so
// every date here is shown as an estimate.

const DAY_MS = 24 * 60 * 60 * 1000;

/** The date `n` weekdays after `from` (weekends skipped; holidays aren't known). */
export function addBusinessDays(from: Date, n: number): Date {
  const d = new Date(from.getTime());
  let left = n;
  while (left > 0) {
    d.setTime(d.getTime() + DAY_MS);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) left--;
  }
  return d;
}

export const BANK_DAYS_MIN = 2;
export const BANK_DAYS_MAX = 4;

/** Estimated window for a released payment to reach the vendor's bank. */
export function estimatedBankArrival(releasedAt: Date) {
  return { from: addBusinessDays(releasedAt, BANK_DAYS_MIN), to: addBusinessDays(releasedAt, BANK_DAYS_MAX) };
}

/** "Mon 14 Dec" in Sydney time. */
export function shortSydneyDate(d: Date) {
  return new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Sydney" })
    .format(d)
    .replace(",", "");
}

/** "Wed 9 Dec – Fri 11 Dec" */
export function bankArrivalText(releasedAt: Date) {
  const { from, to } = estimatedBankArrival(releasedAt);
  return `${shortSydneyDate(from)} – ${shortSydneyDate(to)}`;
}

/** When a payment of this kind is released to the vendor. */
export function releaseRule(kind: string) {
  return kind === "deposit" ? "when you confirm the booking" : "when the customer approves this payment's work";
}

/** One line for the vendor: when this payment becomes theirs, and when it reaches the bank. */
export function vendorAvailability(m: { kind: string; funding_status: string; payout_status: string; paid_out_at?: string | null }) {
  if (m.payout_status === "paid" && m.paid_out_at) {
    return `Released. Estimated in your bank ${bankArrivalText(new Date(m.paid_out_at))}.`;
  }
  if (m.payout_status === "reversed") return "This payout was taken back for a refund.";
  if (m.funding_status === "refunded") return "Refunded to the customer.";
  const held = m.funding_status === "funded" || m.funding_status === "partially_refunded" ? "Paid and held by Evntly. " : "";
  return `${held}Released to you ${releaseRule(m.kind)}, then usually in your bank ${BANK_DAYS_MIN}–${BANK_DAYS_MAX} business days later.`;
}
