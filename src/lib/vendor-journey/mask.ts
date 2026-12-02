// Client-safe (no node:crypto): used in the admin code message.

/** "j***@gmail.com": names the claiming account in the code message without exposing it. */
export function maskEmail(email: string | null | undefined): string {
  const e = (email ?? "").trim();
  const at = e.lastIndexOf("@");
  if (at < 1) return "an account";
  return `${e[0]}***${e.slice(at)}`;
}

/** A code works for this long once marked sent (same as verify_ownership_code). */
export const CODE_VALID_HOURS = 72;
export function codeExpired(sentAt: string | null | undefined, now = Date.now()): boolean {
  return !!sentAt && now - new Date(sentAt).getTime() > CODE_VALID_HOURS * 3_600_000;
}
