import { createHash, randomInt } from "node:crypto";

// Business-domain email verification (migration 20261205090000). The
// database decides whether a business email is TRUSTED (published on the
// official website, matching its domain, not a shared/personal provider, no
// duplicates); this module only holds the flag and small helpers.
//
// Off until the migration is applied and verified:
//   CLAIM_BUSINESS_EMAIL_VERIFY=on

export function businessEmailVerifyEnabled(): boolean {
  return process.env.CLAIM_BUSINESS_EMAIL_VERIFY === "on";
}

/** 6 digits: typed from an email on a phone. */
export function newEmailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Only the hash goes to the database. Spaces and dashes people paste are ignored. */
export function hashEmailCode(code: string): string {
  return createHash("sha256").update(code.replace(/[\s-]/g, "")).digest("hex");
}

export const EMAIL_CODE_PATTERN = /^\d{6}$/;

/** "hello@rosalia.com.au" → "h•••@rosalia.com.au" (the domain is public; the mailbox isn't shown). */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "your business email";
  return `${local[0]}•••@${domain}`;
}
