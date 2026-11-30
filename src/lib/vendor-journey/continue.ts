import "server-only";
import { openHandoff } from "@/lib/vendor-journey/handoff";
import { draftByToken, draftFromCookie, setDraftCookie } from "@/lib/vendor-journey/server";

export const AFTER_SIGN_IN_PATH = "/become-a-vendor/save";

/**
 * After a journey sign-in: if this browser has no draft but the sign-in
 * carried a sealed handoff made for this same (verified) email, put that
 * draft on this browser. Used by the email-code action and by
 * /become-a-vendor/continue (email link, Google).
 */
export async function adoptHandoff(sealed: string | null | undefined, user: { email?: string | null; email_confirmed_at?: string | null }) {
  if (!sealed || !user.email || !user.email_confirmed_at) return;
  if (await draftFromCookie()) return;
  const token = openHandoff(sealed, user.email);
  if (token && (await draftByToken(token))) await setDraftCookie(token);
}

/** The `h` parameter of a /become-a-vendor/continue path, if any. */
export function handoffFrom(path: string): string | null {
  try {
    return new URL(path, "https://evntly.invalid").searchParams.get("h");
  } catch {
    return null;
  }
}
