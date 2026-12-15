// One discount per payment (Sai, 15 Dec 2026): the launch offer, a discount
// code the customer types, a referred friend's welcome discount or Evntly
// credit, whichever saves the customer most.
//
// Codes, referral welcomes and credit come out of Evntly's commission on
// that payment and are never more than it, so Stripe still pays the vendor
// their full share from the customer's charge. Only the launch offer is
// topped up to the vendor by bank (see launch-offer.ts). The database
// re-checks every rule under a lock: see
// supabase/migrations/20261223120000_discount_codes_referrals.sql.

import { commissionCents, formatAud } from "./money";

export type DiscountKind = "launch_offer" | "code" | "referral" | "credit";

export const DISCOUNT_KINDS: readonly DiscountKind[] = ["launch_offer", "code", "referral", "credit"];

export function isDiscountKind(v: unknown): v is DiscountKind {
  return typeof v === "string" && (DISCOUNT_KINDS as readonly string[]).includes(v);
}

/** Whether Evntly tops this discount up to the vendor by bank (only the launch offer). */
export function isToppedUp(kind: string | null | undefined, discountCents: number) {
  return discountCents > 0 && (kind ?? "launch_offer") === "launch_offer";
}

/** Codes are stored and compared upper-case, letters and digits only. */
export function normalizeCode(input: string) {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export const CODE_PATTERN = /^[A-Z0-9]{3,24}$/;

export type DiscountCodeRule = { kind: "fixed"; amount_cents: number | null } | { kind: "percent"; percent_bps: number | null };

/** The most a commission-funded discount can be on one payment. */
export function commissionCapCents(amountCents: number, commissionBps: number) {
  return Math.min(commissionCents(amountCents, commissionBps), Math.max(0, amountCents - 1));
}

/** What a code takes off one payment, before the commission cap. */
export function codeFaceValueCents(rule: { kind: string; amount_cents?: number | null; percent_bps?: number | null }, amountCents: number) {
  if (rule.kind === "fixed") return Math.max(0, rule.amount_cents ?? 0);
  if (rule.kind === "percent") return Math.max(0, Math.floor((amountCents * (rule.percent_bps ?? 0)) / 10_000));
  return 0;
}

/** A commission-funded discount on one payment: the asked-for amount, capped at the commission. */
export function cappedDiscountCents(wantCents: number, amountCents: number, commissionBps: number) {
  return Math.max(0, Math.min(Math.floor(wantCents), commissionCapCents(amountCents, commissionBps)));
}

export type DiscountOption = { kind: DiscountKind; cents: number; codeId?: string };

/**
 * The order to try discounts in: biggest saving first. On a tie the
 * commission-funded one goes first (it costs Sai no bank transfer), and
 * credit goes last so it's kept for a payment nothing else covers.
 */
export function rankDiscounts(options: DiscountOption[]): DiscountOption[] {
  const tieOrder: Record<DiscountKind, number> = { code: 0, referral: 1, launch_offer: 2, credit: 3 };
  return options.filter((o) => o.cents > 0).sort((a, b) => b.cents - a.cents || tieOrder[a.kind] - tieOrder[b.kind]);
}

/** The line on the pay sheet and receipts. */
export function discountLabel(kind: string | null | undefined, code?: string | null) {
  switch (kind) {
    case "code":
      return code ? `Code ${code}` : "Discount code";
    case "referral":
      return "Friend's welcome discount";
    case "credit":
      return "Evntly credit";
    default:
      return "Evntly launch offer";
  }
}

/** What the customer sees under a paid payment that had a discount. */
export function customerDiscountNote(kind: string | null | undefined, amountCents: number, discountCents: number, code?: string | null) {
  return `You paid ${formatAud(amountCents - discountCents)} with ${discountLabel(kind, code).replace(/^Code /, "code ")} (${formatAud(discountCents)} off)`;
}

/** What the vendor sees under a paid payment that had a discount. */
export function vendorDiscountNote(kind: string | null | undefined, amountCents: number, discountCents: number) {
  const paid = formatAud(amountCents - discountCents);
  if (isToppedUp(kind, discountCents)) return `Customer paid ${paid}; Evntly pays you the ${formatAud(discountCents)} launch offer separately`;
  return `Customer paid ${paid} with an Evntly discount; Evntly covers it from its commission, so your payout is unchanged`;
}

/** Why a typed code wasn't applied, in words the customer can act on. */
export type CodeProblem = "format" | "unknown" | "inactive" | "not_started" | "expired" | "min_total" | "first_booking" | "used" | "full" | "smaller" | "unavailable";

export function codeProblemText(problem: CodeProblem, extra?: { minTotalCents?: number }) {
  switch (problem) {
    case "format":
    case "unknown":
      return "That code isn't valid. Check it and try again.";
    case "inactive":
    case "expired":
      return "That code has expired.";
    case "not_started":
      return "That code isn't active yet.";
    case "min_total":
      return `That code is for bookings of ${formatAud(extra?.minTotalCents ?? 0)} or more.`;
    case "first_booking":
      return "That code is for your first booking through Evntly.";
    case "used":
      return "You've already used that code.";
    case "full":
      return "That code has been fully used.";
    case "smaller":
      return "You already have a bigger discount on this payment, so we kept that one.";
    case "unavailable":
      return "That code can't be used on this booking. It may be for first bookings only, or already used.";
  }
}

/** Checks a code row against the rules the app can see before reserving it (the database re-checks). */
export function checkCodeRules(
  c: { active: boolean; starts_at: string | null; expires_at: string | null; min_total_cents: number },
  planTotalCents: number,
  now: Date
): CodeProblem | null {
  if (!c.active) return "inactive";
  if (c.starts_at && now.getTime() < new Date(c.starts_at).getTime()) return "not_started";
  if (c.expires_at && now.getTime() >= new Date(c.expires_at).getTime()) return "expired";
  if (planTotalCents < c.min_total_cents) return "min_total";
  return null;
}
