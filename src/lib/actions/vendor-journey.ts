"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, clientIp, RATE_LIMIT_ERROR } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email";
import { categoryLabel } from "@/lib/config";
import { foundingCampaignFromCookie, foundingSourceFromCookie, recordFunnelEvent } from "@/lib/funnel-events";
import { FINISH_PATH } from "@/lib/listing-completion";
import { packageRow, packageSchema } from "@/lib/package-schema";
import { createVendorListing } from "@/lib/vendor-listing-create";
import { assistListing } from "@/lib/vendor-journey/assist";
import { newOwnershipCode } from "@/lib/vendor-journey/ownership";
import { approvedPackages, instagramHandle, parseDraft, readyToSave, websiteUrl, worthSaving, type ListingDraft } from "@/lib/vendor-journey/draft";
import {
  clearDraftCookie,
  draftByToken,
  draftExpiry,
  draftFromCookie,
  draftsDb,
  logDraftEvent,
  newDraftToken,
  pendingDraftFor,
  resumePath,
  setDraftCookie,
} from "@/lib/vendor-journey/server";

// Vendor journey (/become-a-vendor). A visitor builds a private listing
// before having an account; it is saved on this browser and, once it has a
// category and a name, on our server behind a secret token. Nothing here
// publishes anything: see saveDraftAsListing for how a draft becomes a
// (still private, draft-status) listing.

export type DraftSaveState = { ok: true; savedAt: string; onServer: boolean } | { ok: false; error: string };

const visitorIdOk = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null);

/** Save (or create) this browser's server copy of the draft. Called when a step is finished. */
export async function saveListingDraft(input: unknown, visitorId?: string): Promise<DraftSaveState> {
  const draft = parseDraft(input);
  const now = new Date().toISOString();
  if (!worthSaving(draft)) return { ok: true, savedAt: now, onServer: false };
  const db = draftsDb();
  if (!db) return { ok: true, savedAt: now, onServer: false };

  const existing = await draftFromCookie();
  if (existing) {
    const { error } = await db
      .from("vendor_listing_drafts")
      .update({ data: draft, updated_at: now, expires_at: draftExpiry() })
      .eq("id", existing.row.id)
      .is("claimed_at", null);
    if (error) return { ok: false, error: "We couldn't save to our server. Your answers are still saved on this device." };
    return { ok: true, savedAt: now, onServer: true };
  }

  if (!(await checkRateLimit("listingDraftIp", await clientIp()))) return { ok: false, error: RATE_LIMIT_ERROR };
  const { token, hash } = newDraftToken();
  const { error } = await db.from("vendor_listing_drafts").insert({
    token_hash: hash,
    origin: "self",
    data: draft,
    source: await foundingSourceFromCookie(),
    campaign: await foundingCampaignFromCookie(),
    visitor_id: visitorIdOk(visitorId),
    expires_at: draftExpiry(),
  });
  if (error) {
    console.error("[vendor-journey] draft insert failed:", error.message);
    return { ok: false, error: "We couldn't save to our server. Your answers are still saved on this device." };
  }
  await setDraftCookie(token);
  await recordFunnelEvent("draft_saved", { visitorId: visitorIdOk(visitorId) });
  return { ok: true, savedAt: now, onServer: true };
}

const emailSchema = z.object({
  email: z.email("Enter a valid email address.").max(254),
  consent: z.literal(true, { error: "Tick the box so we can email you the link." }),
});

/**
 * "Email me a link to finish later": a one-off email with a new private
 * link to this draft. The old link stops working (the token is replaced).
 * Same reply whether or not the address has an Evntly account.
 */
export async function emailDraftLink(input: { email: string; consent: boolean }): Promise<{ ok: boolean; message: string }> {
  const parsed = emailSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check your email address." };
  const email = parsed.data.email.trim();
  const existing = await draftFromCookie();
  if (!existing) return { ok: false, message: "Answer the first two questions so there's something to save." };
  if (!(await checkRateLimit("listingDraftEmailIp", await clientIp())) || !(await checkRateLimit("listingDraftEmail", email))) {
    return { ok: false, message: RATE_LIMIT_ERROR };
  }
  const db = draftsDb();
  if (!db) return { ok: false, message: "Saving isn't available right now. Your answers are still saved on this device." };
  const { token, hash } = newDraftToken();
  const { error } = await db
    .from("vendor_listing_drafts")
    .update({ token_hash: hash, email, updated_at: new Date().toISOString(), expires_at: draftExpiry() })
    .eq("id", existing.row.id)
    .is("claimed_at", null);
  if (error) return { ok: false, message: "We couldn't send the link. Please try again." };
  await setDraftCookie(token);
  const name = existing.draft.businessName.trim() || "your business";
  await sendEmail({
    to: email,
    subject: `Finish your ${name} listing on Evntly`,
    heading: "Your listing is saved",
    lines: [
      `Here's your private link to keep building the ${name} listing you started on Evntly. It's not public, and nothing goes live until you create an account, add your ABN and submit it for review.`,
      "The link works for 30 days. Don't forward it: anyone with it can edit your draft.",
    ],
    cta: { label: "Continue my listing", path: resumePath(token) },
    footer: "You're getting this one email because you asked for a link to your Evntly listing draft. We won't email you again unless you create an account.",
  });
  await recordFunnelEvent("draft_link_sent");
  return { ok: true, message: `Sent. Check ${email} for your link.` };
}

const assistSchema = z.object({ notes: z.string().max(1500).catch("") });

/** Suggested description + packages from the vendor's own answers. Nothing is saved. */
export async function suggestListingCopy(input: unknown, notes: string) {
  if (!(await checkRateLimit("listingAssistIp", await clientIp()))) return { error: RATE_LIMIT_ERROR };
  const draft = parseDraft(input);
  if (!draft.serviceType || !draft.businessName.trim()) return { error: "Answer the first questions first." };
  const result = await assistListing({ ...draft, notes: assistSchema.parse({ notes }).notes });
  await recordFunnelEvent("suggestion_used", { detail: result.writer });
  return { bio: result.bio, packages: result.packages };
}

/** Claim link from our team: open the prepared draft on this browser. */
export async function openClaimLink(token: string) {
  const found = await draftByToken(token);
  if (!found || found.row.origin !== "assisted") redirect("/become-a-vendor?link=expired");
  const db = draftsDb();
  if (db && !found.row.claim_opened_at) {
    await db.from("vendor_listing_drafts").update({ claim_opened_at: new Date().toISOString() }).eq("id", found.row.id);
  }
  if (!found.row.claim_opened_at) await logDraftEvent(found.row.id, "link_opened", null);
  await setDraftCookie(token);
  await recordFunnelEvent("claim_link_opened", { source: null });
  redirect("/become-a-vendor/start?review=1");
}

/** Start again: forget this browser's draft (the server copy expires on its own). */
export async function forgetDraft() {
  await clearDraftCookie();
  return { ok: true };
}

const saveSchema = z.object({
  abn: z.string().trim().max(20),
  gstRegistered: z.boolean(),
  acceptedVendorAgreement: z.boolean(),
  phone: z.string().trim().max(30).catch(""),
  photoHelp: z.boolean().catch(false),
});

export type SaveListingState = { error?: string } | null;

function socialLink(d: ListingDraft) {
  const ig = instagramHandle(d.instagram);
  return ig ? `https://www.instagram.com/${ig}/` : websiteUrl(d.website);
}

/**
 * The owner turns their draft into their listing. Requires a signed-in
 * account with a VERIFIED email, a valid ABN and the Vendor Service
 * Agreement (createVendorListing). The listing is saved as a private draft;
 * the owner then adds photos and submits it for review on the finish page,
 * and an admin approves it before anyone can see it.
 */
export async function saveDraftAsListing(input: unknown): Promise<SaveListingState> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the form and try again." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { error: "Log in to save your listing." };
  if (!user.email_confirmed_at) return { error: "Confirm your email address first. We sent you a code when you signed up." };

  const pending = await pendingDraftFor({ email: user.email, emailVerified: true });
  if (!pending) return { error: "We couldn't find your draft. It may have expired; start again from Become a vendor." };
  const { row, draft } = pending;
  if (!readyToSave(draft)) return { error: "A few questions are still unanswered. Go back to your draft to finish them." };

  // 1. Claim it in the database (reserve_listing_draft, migration
  //    20261201090000): row-locked, single use, bound to the link this browser
  //    holds (a replaced or revoked link stops working), and idempotent for
  //    the same user, so a retry after a network failure resumes the claim.
  //    The database also decides how ownership is proven.
  const db = draftsDb();
  if (!db) return { error: "Saving isn't available right now. Try again shortly." };
  const { data: claimRows, error: claimError } = await db.rpc("reserve_listing_draft", {
    p_draft_id: row.id,
    p_user_id: user.id,
    p_user_email: user.email,
    p_token_hash: pending.tokenHash,
    p_code: newOwnershipCode(),
  });
  if (claimError) {
    console.error("[vendor-journey] claim failed:", claimError.message);
    return { error: "We couldn't save your listing just now. Please try again." };
  }
  const claim = (claimRows as { status: string }[] | null)?.[0]?.status ?? "not_found";
  if (claim === "saved") {
    // Saved on an earlier attempt (the reply was lost): finish the extras.
    await finishSavedListing(supabase, row, draft, parsed.data.photoHelp);
    await clearDraftCookie();
    redirect(FINISH_PATH);
  }
  if (claim !== "claimed" && claim !== "resumed") return { error: CLAIM_ERRORS[claim] ?? CLAIM_ERRORS.not_found };
  const release = async (why: string) => {
    const { error } = await db.rpc("release_listing_draft", { p_draft_id: row.id, p_user_id: user.id, p_reason: why });
    if (error) console.error("[vendor-journey] release failed (the sweeper will retry):", error.message);
  };

  // Founding place first (same RPC as the claim page). Never blocks saving.
  try {
    const source = (await foundingSourceFromCookie()) ?? (row.origin === "assisted" ? "direct_outreach" : "direct");
    await supabase.rpc("claim_founding_vendor_place", { p_source: source });
  } catch (e) {
    console.error("[vendor-journey] founding claim failed:", e instanceof Error ? e.message : e);
  }

  // 2. Create the listing. The database links it to the claimed draft in the
  //    same transaction (trigger), so the ownership gate can always find it.
  //    If anything fails before the listing exists, the claim is released;
  //    release refuses once a listing exists, so it's always safe to call.
  let result: Awaited<ReturnType<typeof createVendorListing>>;
  try {
    result = await createVendorListing(
      supabase,
      user,
      {
        ...draft,
        locationsServiced: draft.city ? [draft.city] : [],
        phone: parsed.data.phone,
        abn: parsed.data.abn,
        gstRegistered: parsed.data.gstRegistered,
        socialLink: socialLink(draft),
      },
      { acceptedVendorAgreement: parsed.data.acceptedVendorAgreement }
    );
  } catch (e) {
    await release("error while creating the listing");
    throw e;
  }
  if ("error" in result) {
    await release("listing not created");
    return { error: result.error };
  }
  if ("existing" in result) {
    // An account that already had a listing before this claim.
    await release("account already has a listing");
    redirect("/vendor-dashboard");
  }

  // 3. Extras (packages, photo help). Idempotent, so a retry finishes them.
  await finishSavedListing(supabase, row, draft, parsed.data.photoHelp);
  await clearDraftCookie();
  await recordFunnelEvent("listing_created", { detail: row.origin });
  redirect(FINISH_PATH);
}

const CLAIM_ERRORS: Record<string, string> = {
  taken: "This listing has already been claimed. If it's your business, email hello@evntlyapp.com and we'll sort it out.",
  closed: "This link has expired or been cancelled. Email hello@evntlyapp.com and we'll send you a new one.",
  replaced: "We've sent you a newer link for this listing. Please open the latest one.",
  forbidden: "This listing was prepared for a different email address. Log in with that email, or email hello@evntlyapp.com.",
  not_found: "We couldn't find your draft. It may have expired; start again from Become a vendor.",
};

/**
 * After the listing exists: copy the packages the owner approved (only if the
 * listing has none yet) and record a photo-help request (once). Safe to run
 * again after a partial failure.
 */
async function finishSavedListing(
  supabase: Awaited<ReturnType<typeof createClient>>,
  row: { id: string; origin: "self" | "assisted" },
  draft: ListingDraft,
  photoHelp: boolean
) {
  const { data: mine } = await supabase.rpc("my_service_providers").select("id, created_at").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const providerId = (mine?.id as string | undefined) ?? null;
  if (!providerId) {
    console.error("[vendor-journey] listing saved but not readable yet; extras skipped", row.id);
    return;
  }
  const { count } = await supabase.from("vendor_packages").select("id", { count: "exact", head: true }).eq("provider_id", providerId);
  if (!count) {
    // A bad package is skipped, not fatal.
    for (const p of approvedPackages(draft)) {
      const pkg = packageSchema.safeParse({
        name: p.name,
        description: p.description,
        price: p.price,
        includedHours: p.includedHours,
        extraHourPrice: null,
        inclusions: p.inclusions,
        deliveryDays: null,
        depositPercent: null,
        active: true,
      });
      if (pkg.success) await supabase.from("vendor_packages").insert({ ...packageRow(pkg.data), provider_id: providerId });
    }
  }
  if (row.origin === "assisted" && photoHelp) {
    const { count: open } = await supabase
      .from("listing_setup_requests")
      .select("id", { count: "exact", head: true })
      .eq("provider_id", providerId);
    if (!open) {
      await supabase.from("listing_setup_requests").insert({
        provider_id: providerId,
        services: `Prepared with Evntly (${categoryLabel(draft.serviceType)}). Owner asked us to add the photos they sent.`,
        photo_permission: true,
      });
    }
  }
}
