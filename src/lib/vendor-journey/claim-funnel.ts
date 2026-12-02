import "server-only";
import { cookies } from "next/headers";
import { recordFunnelEvent } from "@/lib/funnel-events";
import { DRAFT_COOKIE } from "@/lib/vendor-journey/server";

// Claim funnel steps recorded by the app (migration 20261202100000 allows
// them). The database records ownership_verified and listing_published
// itself, so every admin path is counted. All anonymous: the event, a short
// code, and this browser's random visitor id (from its cookie).

export type AuthMethod = "password" | "code" | "link" | "google" | "apple" | "email_code";

/**
 * Someone signed in (any method) while this browser holds a listing draft:
 * the step between "started saving" and "listing saved". Accounts signing in
 * for anything else aren't counted.
 */
export async function recordAuthCompleted(method: AuthMethod | (() => Promise<AuthMethod>)): Promise<void> {
  try {
    if (!(await cookies()).get(DRAFT_COOKIE)?.value) return;
    await recordFunnelEvent("auth_completed", { detail: typeof method === "function" ? await method() : method });
  } catch {
    // Measurement never breaks sign-in.
  }
}

/** A vendor added to a listing that is still being set up (photo or package). */
export async function recordProfileEnhanced(status: unknown, what: "photo" | "package"): Promise<void> {
  if (status !== "draft") return;
  await recordFunnelEvent("profile_enhanced", { detail: what });
}
