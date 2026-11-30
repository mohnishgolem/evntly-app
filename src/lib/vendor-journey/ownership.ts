import { randomInt, timingSafeEqual } from "node:crypto";

// Who may continue a private draft, and how a claimant proves they own the
// business (migration 20261201090000). Pure functions, so the rules are
// tested on their own; the server code in server.ts and the claim action
// call them.
//
// A claim link alone NEVER proves ownership. It only lets someone see and
// start claiming the draft. Ownership is proven one of two ways:
//   * email_match:  their verified account email is the email the owner gave
//                   us when they said yes to a prepared draft;
//   * channel_code: they send a short code from the business's own Instagram
//                   (or the email published on its website), the channel we
//                   contacted them through, and an admin confirms where it
//                   came from. Until then the listing can't be approved.

export type DraftAccessRow = { origin: "self" | "assisted"; email: string | null };
export type ClaimUser = { email?: string | null; emailVerified: boolean };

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

export type Ownership =
  | { method: "email_match"; verifiedAt: string; code: null }
  | { method: "channel_code"; verifiedAt: null; code: string };

/**
 * How this claimant will prove ownership of an assisted draft. A draft tied
 * to an email can only ever be claimed by that email (throws otherwise, as a
 * second line of defence behind canContinueFromCookie).
 */
export function ownershipFor(row: DraftAccessRow, userEmail: string, now = new Date()): Ownership {
  if (row.email) {
    if (norm(row.email) !== norm(userEmail)) throw new Error("This prepared draft belongs to a different email address.");
    return { method: "email_match", verifiedAt: now.toISOString(), code: null };
  }
  return { method: "channel_code", verifiedAt: null, code: newOwnershipCode() };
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
