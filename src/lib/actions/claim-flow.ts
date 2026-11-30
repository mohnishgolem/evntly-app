"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isValidAbn, normalizeAbn } from "@/lib/abn";
import { recordFunnelEvent } from "@/lib/funnel-events";
import { FINISH_PATH } from "@/lib/listing-completion";
import { draftByToken, draftsDb, logDraftEvent, setDraftCookie } from "@/lib/vendor-journey/server";
import { passwordlessVendorSignIn } from "@/lib/vendor-journey/paths";

// The three-screen claim of a prepared listing (workstream B, PR 4):
//   1. Review  (the claim link page)  → "Yes, it's my business"
//   2. Sign in (email code or Google)
//   3. Confirm & save
// Then the finish page shows what's left (ABN, photos, package, ownership).

/**
 * Screen 1 → 2. Same bookkeeping as openClaimLink (first open recorded, the
 * draft put on this browser), but straight on to signing in instead of the
 * builder: the owner has just seen the whole listing.
 */
export async function confirmClaimLink(token: string) {
  const found = await draftByToken(token);
  if (!found || found.row.origin !== "assisted") redirect("/become-a-vendor?link=expired");
  const db = draftsDb();
  if (db && !found.row.claim_opened_at) {
    await db.from("vendor_listing_drafts").update({ claim_opened_at: new Date().toISOString() }).eq("id", found.row.id);
  }
  if (!found.row.claim_opened_at) await logDraftEvent(found.row.id, "link_opened", null);
  await setDraftCookie(token);
  await recordFunnelEvent("claim_link_opened", { source: null });
  await recordFunnelEvent("claim_started", { source: null });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/become-a-vendor/save");
  redirect(passwordlessVendorSignIn() ? "/become-a-vendor/sign-in" : "/become-a-vendor/start?review=1");
}

export type BusinessDetailsState = { error?: string; ok?: boolean } | null;

/**
 * Finish page: the ABN (and GST, phone) for a listing saved without one.
 * The listing must be the caller's own (RLS on service_providers, and the
 * my_service_providers check). Submitting and approval are refused by the
 * database until a valid ABN is there (20261203090000).
 */
export async function saveListingAbn(providerId: string, input: { abn: string; gstRegistered: boolean; phone?: string }): Promise<BusinessDetailsState> {
  if (typeof providerId !== "string" || !providerId) return { error: "Listing not found." };
  const abn = normalizeAbn(typeof input?.abn === "string" ? input.abn : "");
  if (!abn || !isValidAbn(abn)) return { error: "That doesn't look like a valid ABN. Check it at abr.business.gov.au." };
  const phone = typeof input?.phone === "string" ? input.phone.trim().slice(0, 30) : "";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Log in first." };
  const { data: own } = await supabase.rpc("my_service_providers").select("id").eq("id", providerId).maybeSingle();
  if (!own) return { error: "Listing not found." };
  const { error } = await supabase
    .from("service_providers")
    .update({ abn, gst_registered: input.gstRegistered === true, ...(phone ? { phone } : {}) })
    .eq("id", providerId);
  if (error) return { error: "We couldn't save your ABN. Please try again." };
  revalidatePath(FINISH_PATH);
  return { ok: true };
}

/** Signed in with the wrong email for a prepared listing: sign out and try again (the draft stays on this browser). */
export async function signOutToClaim() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/become-a-vendor/sign-in");
}
