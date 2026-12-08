"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isValidAbn, normalizeAbn } from "@/lib/abn";
import { abnLookupOn, fetchAbnDetails, type AbnDetails } from "@/lib/abn-lookup";
import { checkRateLimit } from "@/lib/rate-limit";
import { recordFunnelEvent, visitorIdFromCookie } from "@/lib/funnel-events";
import { FINISH_PATH } from "@/lib/listing-completion";
import { markClaimLinkOpened } from "@/lib/vendor-journey/claim-open";
import { claimFirstFor, claimThreeScreens, passwordlessVendorSignIn } from "@/lib/vendor-journey/paths";
import { claimFirstAutoSave, rememberClaim } from "@/lib/vendor-journey/claim-first";
import { draftByToken, draftsDb, inviteStateByToken, logDraftEvent } from "@/lib/vendor-journey/server";
import { hashInviteToken } from "@/lib/founding/tokens";
import { CONTINUE_PATH } from "@/lib/vendor-journey/handoff";
import { requestEmailCode } from "@/lib/actions/auth";

// The three-screen claim of a prepared listing (workstream B, PR 4):
//   1. Review  (the claim link page)  → "Yes, it's my business"
//   2. Sign in (email code or Google)
//   3. Confirm & save
// Then the finish page shows what's left (ABN, photos, package, ownership).

/**
 * Screen 1 → 2. Same bookkeeping as openClaimLink (shared helper), but
 * straight on to signing in instead of the builder: the owner has just seen
 * the whole listing.
 */
export async function confirmClaimLink(token: string) {
  if (!(await markClaimLinkOpened(token))) redirect("/become-a-vendor?link=expired");
  await recordFunnelEvent("claim_started", { source: null });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/become-a-vendor/save");
  redirect(claimThreeScreens() && passwordlessVendorSignIn() ? "/become-a-vendor/sign-in" : "/become-a-vendor/start?review=1");
}

export type BusinessDetailsState = { error?: string; ok?: boolean } | null;

/**
 * Finish page: the optional ABN (and GST, phone) for a listing saved without one.
 * The listing must be the caller's own (RLS on service_providers, and the
 * my_service_providers check). Submitting and approval are refused by the
 * database while an invalid ABN is there (20261203090000, 20261219090000).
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
  await recordFunnelEvent("abn_added", { source: null });
  revalidatePath(FINISH_PATH);
  return { ok: true };
}

/** Finish page: the registered name for an ABN, to confirm (null when off, unknown or the register is down). */
export async function lookupAbn(raw: string): Promise<AbnDetails | null> {
  const abn = normalizeAbn(typeof raw === "string" ? raw : "");
  if (!abn || !isValidAbn(abn) || !abnLookupOn()) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !(await checkRateLimit("abnLookupUser", user.id))) return null;
  return fetchAbnDetails(abn);
}

/** Signed in with the wrong email for a prepared listing: sign out and try again (the draft stays on this browser). */
export async function signOutToClaim() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/become-a-vendor/sign-in");
}

export type StartClaimState = { error?: string; fieldErrors?: { email?: string[]; agree?: string[] } } | null;

/**
 * Claim-first: the claim page's one form. One consent tick (Terms, Vendor
 * Service Agreement, Privacy Policy) and an emailed code. The code goes to
 * the email the owner gave us in our chat when there is one (never one we
 * found published, and never an address typed over it); otherwise to the
 * address they type. The address is never echoed back to the page. Rate
 * limits, the claim reservation and the ownership rules are the existing
 * ones: this only removes screens.
 */
export async function startClaim(token: string, _prev: StartClaimState, formData: FormData): Promise<StartClaimState> {
  if (formData.get("agree") !== "on") return { fieldErrors: { agree: ["Tick the box to agree and continue"] } };
  const marketing = formData.get("marketingOptIn") === "on";

  // Only invitations in the claim-first journey (all, or the pilot's).
  const preview = await draftByToken(token);
  if (!preview || !claimFirstFor(preview.row)) redirect(`/become-a-vendor/claim/${encodeURIComponent(token)}`);
  const found = await markClaimLinkOpened(token);
  if (!found) redirect("/become-a-vendor?link=expired");
  await recordFunnelEvent("claim_started", { source: null });
  // Pilot measurement: link this browser's analytics id (already set by the
  // visitor cookie; nothing new collected) to the invitation, first browser
  // only, so failure events can be attributed to a participant.
  const vid = await visitorIdFromCookie();
  const vdb = draftsDb();
  if (vid && vdb) await vdb.from("vendor_listing_drafts").update({ visitor_id: vid }).eq("id", found.row.id).is("visitor_id", null);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    // Already signed in on this browser: the consent is all that's missing.
    // Save here and go straight to a page (a server action's redirect can't
    // land on the /continue route handler from the client router).
    await rememberClaim(user.email ?? "", marketing);
    const saved = await claimFirstAutoSave({ marketing }, token);
    redirect(saved ?? "/become-a-vendor/save");
  }

  const given = found.row.email_source === "owner_provided" && found.row.email ? found.row.email : null;
  const email = given ?? formData.get("email")?.toString().trim() ?? "";
  const fd = new FormData();
  fd.set("email", email);
  fd.set("agreedToTerms", "on");
  fd.set("next", CONTINUE_PATH);
  const sent = await requestEmailCode(null, fd);
  if (!sent?.codeSent) {
    await recordFunnelEvent("code_failed", { source: null, detail: sent?.fieldErrors?.email ? "bad_email" : "send_failed" });
    if (sent?.fieldErrors?.email) return { fieldErrors: { email: sent.fieldErrors.email } };
    return { error: sent?.error ?? "We couldn't send a code just now. Please try again." };
  }
  await rememberClaim(email, marketing);
  await recordFunnelEvent("code_requested", { source: null, detail: given ? "owner_email" : "typed_email" });
  redirect("/become-a-vendor/sign-in?claim=1");
}

export type DeclineState = { done?: "declined" | "reported" | "email" | "removed"; error?: string } | null;
const DECLINE_REASONS = {
  not_mine: "Not my business",
  not_interested: "Not interested",
  wrong_details: "Details are wrong",
  wrong_email: "Wants to use a different email",
} as const;

/**
 * "Not my business / Not interested / Something's wrong", in the page (a
 * mailto: often does nothing inside Instagram or Facebook).
 *
 * Anyone holding the link can press these, including someone it was
 * forwarded to, so a decline is a REQUEST, never an action: it doesn't revoke
 * the invitation or mark the business do-not-contact. It's logged and the team
 * is emailed (at most once a day per invitation); staff confirm with the owner
 * in the original chat, then revoke and mark do-not-contact themselves
 * (Admin → Vendor drafts, admin + MFA). Outreach to that business pauses
 * meanwhile. Found in the 2 Dec security review.
 */
export async function declineClaim(token: string, _prev: DeclineState, formData: FormData): Promise<DeclineState> {
  const reason = formData.get("reason")?.toString() as keyof typeof DECLINE_REASONS;
  if (!(reason in DECLINE_REASONS)) return { error: "Choose an option." };
  const done = reason === "wrong_details" ? "reported" : reason === "wrong_email" ? "email" : "declined";
  const found = await draftByToken(token);
  const db = draftsDb();
  if (!db) return { done };
  // Draft-first invite (we never asked them): "Not my business" or "Not
  // interested" cancels it now, deletes the prepared details and adds the
  // business to do-not-contact (decline_draft_first_invite). We err on their
  // side even if the link was forwarded. This works on an EXPIRED invite too
  // (the opt-out must outlive the 14-day link); draftByToken only returns live
  // ones, so an expired link is looked up by its state.
  const expired = found ? null : await inviteStateByToken(token);
  const draftFirst = found ? found.row.prepared_basis === "draft_first_invite" : expired?.state === "expired" && expired.preparedBasis === "draft_first_invite";
  if (draftFirst) {
    if (reason === "not_mine" || reason === "not_interested") {
      const { data: removed, error } = await db.rpc("decline_draft_first_invite", { p_token_hash: hashInviteToken(token), p_reason: DECLINE_REASONS[reason] });
      if (error) {
        console.error("[claim-flow] draft-first decline failed:", error.message);
        return { error: "That didn't go through. Please try again, or reply to our message and we'll delete it." };
      }
      if (removed) {
        await recordFunnelEvent("claim_declined", { source: null, detail: reason });
        const name = (found ? found.draft.businessName : expired?.businessName ?? "").trim() || "A draft-first invite";
        const { emailAdmins } = await import("@/lib/founding/notify");
        await emailAdmins(
          "A draft-first invite was declined",
          `${name}: chose "${DECLINE_REASONS[reason]}" on the claim page. The draft was deleted and the prospect is now do-not-contact. Don't message them again.`,
          { label: "Open vendor drafts", path: "/admin/vendor-drafts" }
        );
      }
      return { done: "removed" };
    }
    // "Details are wrong" is a report, as for any draft. There's no owner email
    // to correct on these, so "different email" is refused: a corrected email
    // would re-prepare it as an "owner said yes" draft.
    if (reason !== "wrong_details") return { error: "Choose an option." };
  }
  if (!found || found.row.origin !== "assisted" || found.row.claimed_at) return { done };
  if (reason === "wrong_email") {
    // Never changed from here: whoever holds a forwarded link could otherwise
    // send the code (and the business) to their own inbox. Staff confirm the
    // new address in the original chat, then use "Correct owner email" in
    // Vendor drafts (admin + MFA), which issues a new link for it.
    const logged = await requestOnce(db, found.row.id, "link_requested", "Owner asks to use a different email (from the claim page; confirm the new address in the original chat, then Correct owner email in Vendor drafts)");
    // Not a decline: kept out of the claim_declined funnel count.
    if (!logged) return { done };
    const name = found.draft.businessName.trim() || "A prepared listing";
    const { emailAdmins } = await import("@/lib/founding/notify");
    await emailAdmins(
      "A vendor wants to claim with a different email",
      `${name}: someone with the claim link says the email we have isn't the one they use. Ask the owner in the original chat which email to use, then press "Correct owner email" on the draft in Vendor drafts and send them the new link there.`,
      { label: "Open vendor drafts", path: "/admin/vendor-drafts" }
    );
    return { done };
  }
  const note = `${DECLINE_REASONS[reason]} (from the claim page; not yet confirmed with the owner)`;
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { count } = await db
    .from("vendor_listing_draft_events")
    .select("id", { count: "exact", head: true })
    .eq("draft_id", found.row.id)
    .eq("action", "removal_requested")
    .gte("created_at", since);
  if (!count) {
    await logDraftEvent(found.row.id, "removal_requested", null, note.slice(0, 500));
    await recordFunnelEvent("claim_declined", { source: null, detail: reason });
    const name = found.draft.businessName.trim() || "A prepared listing";
    const { emailAdmins } = await import("@/lib/founding/notify");
    await emailAdmins(
      reason === "wrong_details" ? "A vendor says their prepared details are wrong" : "Someone asked us to remove a prepared listing",
      reason === "wrong_details"
        ? `${name}: someone with the claim link says the details are wrong. Check and fix the draft, then reply in the original chat.`
        : `${name}: someone with the claim link chose "${DECLINE_REASONS[reason]}". Pause outreach to this business. Confirm with the owner in the original chat within 2 business days, then Revoke the draft in Vendor drafts and mark the prospect do-not-contact. The link may have been forwarded, so nothing was removed automatically.`,
      { label: "Open vendor drafts", path: "/admin/vendor-drafts" }
    );
  }
  return { done };
}

/** Logs a claim-page request at most once a day per invitation. True when logged now. */
async function requestOnce(db: NonNullable<ReturnType<typeof draftsDb>>, draftId: string, action: "link_requested" | "removal_requested", note: string) {
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { count } = await db
    .from("vendor_listing_draft_events")
    .select("id", { count: "exact", head: true })
    .eq("draft_id", draftId)
    .eq("action", action)
    .ilike("note", note.slice(0, 40) + "%")
    .gte("created_at", since);
  if (count) return false;
  await logDraftEvent(draftId, action, null, note.slice(0, 500));
  return true;
}

/** Success screen: "I'll finish later". The checklist keeps everything. */
export async function finishLater() {
  await recordFunnelEvent("finish_later", { source: null });
  redirect("/vendor-dashboard");
}

export type NewLinkState = { done?: boolean; error?: string } | null;

/**
 * An expired invitation: the vendor asks for a new link from the claim page.
 * Logged, and the team is notified, at most once a day per invitation. The
 * team reissues it with one tap (Admin → Vendor drafts → New link), which
 * rotates the token: the old link, and any forwarded copy, stops working.
 * Never revives a claimed or cancelled invitation.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- useActionState passes the previous state first
export async function requestNewClaimLink(token: string, _prev: NewLinkState): Promise<NewLinkState> {
  const invite = await inviteStateByToken(token);
  if (!invite || invite.state !== "expired") return { done: true };
  const db = draftsDb();
  if (!db) return { error: "That didn't go through. Reply to the message we sent you instead." };
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { count } = await db
    .from("vendor_listing_draft_events")
    .select("id", { count: "exact", head: true })
    .eq("draft_id", invite.id)
    .eq("action", "link_requested")
    .gte("created_at", since);
  if (!count) {
    await logDraftEvent(invite.id, "link_requested", null, "from the expired claim page");
    const { emailAdmins } = await import("@/lib/founding/notify");
    await emailAdmins(
      "A vendor asked for a new claim link",
      `${invite.businessName || "A vendor"} opened an expired invitation and asked for a new link. Open Vendor drafts and tap New link, then send it in the same chat.`,
      { label: "Open vendor drafts", path: "/admin/vendor-drafts" }
    );
  }
  return { done: true };
}
