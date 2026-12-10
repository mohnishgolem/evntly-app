// Auto-release of milestone payments (Phase 4): DESIGN ONLY, SWITCHED OFF.
//
// Decides, for one milestone at one moment, whether to do nothing, remind
// the customer, or release the payment to the vendor. Pure: it reads only
// what it's given and changes nothing. No cron or action calls it yet; see
// docs/payments/auto-release-design.md for how it would run and what must
// happen before it's switched on.

/**
 * Hard lock. Auto-release stays off whatever the database says until this
 * is changed in a reviewed pull request, with Sai's approval.
 */
export const AUTO_RELEASE_AVAILABLE = false;

/** Both locks must be open: the code constant and the payments_auto_release setting. */
export function isAutoReleaseEnabled(setting: string | null | undefined, available = AUTO_RELEASE_AVAILABLE) {
  return available && setting === "on";
}

const HOUR = 60 * 60 * 1000;
export const DAY_REMIND_1 = 2;
export const DAY_REMIND_2 = 5;
export const DAY_RELEASE = 7;

export type AutoReleaseCandidate = {
  kind: string;
  work_status: string;
  funding_status: string;
  payout_status: string;
  amount_cents: number;
  refunded_cents: number;
  /** Launch-offer discount: the customer paid amount_cents less this. */
  discount_cents?: number;
  submitted_at: string | null;
  /** Proposed column: set when the customer asks for a refund. */
  refund_requested_at?: string | null;
  /** Proposed column: an admin's reason for holding the payout. */
  payout_hold_reason?: string | null;
  /** Any open or under-review booking dispute on this booking. */
  openBookingDispute: boolean;
  /** Reminder days already sent (from auto_release_reminder events). */
  remindersSent: number[];
};

export type AutoReleaseDecision =
  | { action: "none"; reason: string }
  | { action: "remind"; day: typeof DAY_REMIND_1 | typeof DAY_REMIND_2; releaseAt: Date }
  | { action: "release"; reason: string };

export function autoReleaseDecision(m: AutoReleaseCandidate, now: Date): AutoReleaseDecision {
  if (m.kind === "deposit") return { action: "none", reason: "deposits release when the vendor confirms the booking" };
  if (m.work_status !== "submitted" || !m.submitted_at) return { action: "none", reason: "work isn't awaiting review" };
  if (!["funded", "partially_refunded"].includes(m.funding_status) || m.refunded_cents >= m.amount_cents - (m.discount_cents ?? 0)) {
    return { action: "none", reason: "nothing paid to release" };
  }
  if (m.payout_status !== "not_started") return { action: "none", reason: "payout already started" };
  if ((m.discount_cents ?? 0) > 0 && m.refunded_cents > 0) {
    return { action: "none", reason: "launch-offer payment partly refunded: needs an admin" };
  }
  if (m.openBookingDispute) return { action: "none", reason: "open dispute on the booking" };
  if (m.refund_requested_at) return { action: "none", reason: "customer asked for a refund" };
  if (m.payout_hold_reason) return { action: "none", reason: `admin hold: ${m.payout_hold_reason}` };

  const submitted = new Date(m.submitted_at);
  const elapsed = now.getTime() - submitted.getTime();
  if (Number.isNaN(elapsed) || elapsed < 0) return { action: "none", reason: "submitted time is invalid" };
  const releaseAt = new Date(submitted.getTime() + DAY_RELEASE * 24 * HOUR);

  if (elapsed >= DAY_RELEASE * 24 * HOUR) return { action: "release", reason: `no response ${DAY_RELEASE} days after the work was marked complete` };
  // Only the latest reminder that's due, and each one once.
  if (elapsed >= DAY_REMIND_2 * 24 * HOUR) {
    return m.remindersSent.includes(DAY_REMIND_2)
      ? { action: "none", reason: "final reminder already sent" }
      : { action: "remind", day: DAY_REMIND_2, releaseAt };
  }
  if (elapsed >= DAY_REMIND_1 * 24 * HOUR) {
    return m.remindersSent.includes(DAY_REMIND_1) || m.remindersSent.includes(DAY_REMIND_2)
      ? { action: "none", reason: "reminder already sent" }
      : { action: "remind", day: DAY_REMIND_1, releaseAt };
  }
  return { action: "none", reason: "too early" };
}
