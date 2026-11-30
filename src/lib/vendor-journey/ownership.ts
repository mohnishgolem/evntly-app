import { randomInt, timingSafeEqual } from "node:crypto";

// Who may continue a private draft, and how a claimant proves they own the
// business (migration 20261201100000). Pure functions, so the rules are
// tested on their own; the server code in server.ts and the claim action
// call them.
//
// A claim link alone NEVER proves ownership. The database decides how it is
// proven when the draft is claimed (reserve_listing_draft):
//   * email_match:  their verified email is one the owner GAVE us in our
//                   conversation: verified at once;
//   * email_review: their verified email is one we found published (website,
//                   directory): an admin checks it belongs to the business;
//   * channel_code: no email on file: they send a code from the business's
//                   own Instagram/Facebook thread or website email, and an
//                   admin confirms where it came from.
// Until verified, the listing can't be approved (DB trigger).

export type DraftAccessRow = { origin: "self" | "assisted"; email: string | null };
export type ClaimUser = { email?: string | null; emailVerified: boolean };
export type OwnershipMethod = "email_match" | "email_review" | "channel_code";

const norm = (e: string | null | undefined) => (e ?? "").trim().toLowerCase();

/**
 * May this signed-in user continue the draft that's on their browser (from
 * the httpOnly cookie a resume or claim link set)?
 *   * their own self-started draft: yes;
 *   * a prepared draft tied to an email: only that verified email;
 *   * a prepared draft with no email: any verified account, but the claim
 *     then needs a channel code before the listing can be approved.
 */
export function canContinueFromCookie(row: DraftAccessRow, user: ClaimUser): boolean {
  if (row.origin === "self") return true;
  if (!user.emailVerified || !norm(user.email)) return false;
  return row.email ? norm(row.email) === norm(user.email) : true;
}

// No I, O, 0 or 1: people type these from a screenshot into a DM.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const OWNERSHIP_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

export function newOwnershipCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** "ev-k7 m2pq" → "EVK7M2PQ": what someone actually types back to us. */
export function normaliseCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^EV(?=[A-Z0-9]{6}$)/, "");
}

export function codesMatch(received: string, expected: string | null | undefined): boolean {
  if (!expected) return false;
  const a = Buffer.from(normaliseCode(received));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Shown to the claimant: "EV-K7M2PQ" reads as ours in a DM thread. */
export function displayCode(code: string): string {
  return `EV-${code}`;
}
