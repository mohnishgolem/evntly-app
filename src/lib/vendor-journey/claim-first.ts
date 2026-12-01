import "server-only";
import { cookies } from "next/headers";
import { claimFirst } from "@/lib/vendor-journey/paths";

// Claim-first state carried between the claim page, the code screen and
// /become-a-vendor/continue on ONE browser. Both cookies are httpOnly, so
// page scripts (and whoever holds a forwarded link) never read them:
//   * the email the code went to, so the code screen never puts the owner's
//     address in the page (it only says "the email you gave us");
//   * the consent the vendor ticked on the claim page (Terms, Vendor Service
//     Agreement, Privacy Policy, and their marketing choice), so the listing
//     can save itself after the code. Signing in on another device has no
//     such cookie and falls back to the Save screen and its own tick.

const EMAIL_COOKIE = "evntly_claim_email";
const CONSENT_COOKIE = "evntly_claim_consent";
const MAX_AGE = 60 * 60; // an hour: long enough to find the email, no longer

const opts = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: MAX_AGE };

export async function rememberClaim(email: string, marketing: boolean): Promise<void> {
  const jar = await cookies();
  jar.set(EMAIL_COOKIE, email, opts);
  jar.set(CONSENT_COOKIE, `${Date.now()}.${marketing ? 1 : 0}`, opts);
}

/** The email the claim's code went to (this browser only), or null. */
export async function claimEmail(): Promise<string | null> {
  const v = (await cookies()).get(EMAIL_COOKIE)?.value?.trim();
  return v && v.includes("@") && v.length <= 254 ? v : null;
}

/** The consent ticked on this browser within the hour, or null. */
export async function claimConsent(now = Date.now()): Promise<{ at: number; marketing: boolean } | null> {
  const v = (await cookies()).get(CONSENT_COOKIE)?.value ?? "";
  const m = /^(\d{10,16})\.([01])$/.exec(v);
  if (!m) return null;
  const at = Number(m[1]);
  if (!(at <= now && now - at <= MAX_AGE * 1000)) return null;
  return { at, marketing: m[2] === "1" };
}

export async function forgetClaim(): Promise<void> {
  const jar = await cookies();
  jar.delete(EMAIL_COOKIE);
  jar.delete(CONSENT_COOKIE);
}

/**
 * After a journey sign-in on the browser that ticked the agreements on the
 * claim page within the hour: save the listing (same claim RPC, checks and
 * consent records as the Save screen) and say where to go. Null = use the
 * Save screen (another browser, no consent, or an error it will explain).
 * Called by /become-a-vendor/continue and by the email-code action.
 */
export async function claimFirstAutoSave(given?: { marketing: boolean }, linkToken?: string): Promise<string | null> {
  // `given`: consent ticked in this very request (the cookie may not read back yet).
  const consent = claimFirst() ? (given ?? (await claimConsent())) : null;
  if (!consent) return null;
  // The one tick covered Terms, Privacy, the Vendor Service Agreement and its
  // fee schedule: record them all (current versions, server timestamps),
  // whichever way they signed in (the code here, or the email's button on
  // this same browser, which skips the code form's own sign-up records).
  {
    const { USER_DOCUMENTS, VENDOR_DOCUMENTS } = await import("@/lib/legal/versions");
    const { createClient } = await import("@/lib/supabase/server");
    const supabase = await createClient();
    const { error } = await supabase.rpc("record_legal_acceptance", { p_documents: [...USER_DOCUMENTS, ...VENDOR_DOCUMENTS], p_context: "vendor_onboarding" });
    if (error) {
      console.error("[claim-first] consent not recorded; Save screen instead:", error.message);
      return null;
    }
    if (consent.marketing) await supabase.rpc("set_marketing_consent", { p_granted: true, p_context: "vendor_onboarding" });
  }
  const { saveClaimedDraft } = await import("@/lib/actions/vendor-journey");
  const { FINISH_PATH } = await import("@/lib/listing-completion");
  const { recordFunnelEvent } = await import("@/lib/funnel-events");
  // Recorded just above from their tick: the save finds it on file and doesn't record it twice.
  const res = await saveClaimedDraft({ abn: "", gstRegistered: false, acceptedVendorAgreement: false, phone: "", photoHelp: false }, linkToken);
  if ("error" in res) {
    console.error("[claim-first] auto-save fell back to the Save screen:", res.error);
    return null;
  }
  await forgetClaim();
  if (res.to === FINISH_PATH) {
    await recordFunnelEvent("claim_saved", { source: null });
    return "/become-a-vendor/saved";
  }
  return res.to;
}
