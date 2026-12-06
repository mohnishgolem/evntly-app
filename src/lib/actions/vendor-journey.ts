"use server";

import { redirect } from "next/navigation";
import { vendorAgreementOnFile } from "@/lib/legal/vendor-agreement";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, clientIp, RATE_LIMIT_ERROR } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email";
import { categoryLabel } from "@/lib/config";
import { foundingCampaignFromCookie, foundingSourceFromCookie, recordFunnelEvent } from "@/lib/funnel-events";
import { campaignFromParams, isFoundingSource, resolveFoundingTags, sourceFromParams } from "@/lib/founding/sources";
import { parseSourceParams } from "@/lib/page-views";
import { recordApplicationCampaign } from "@/lib/founding/record-campaign";
import { FINISH_PATH, quoteProfileEnabled } from "@/lib/listing-completion";
import { packageRow, packageSchema } from "@/lib/package-schema";
import { createVendorListing } from "@/lib/vendor-listing-create";
import { claimSaveBeforeAbn } from "@/lib/vendor-journey/paths";
import { markClaimLinkOpened } from "@/lib/vendor-journey/claim-open";
import { assistListing } from "@/lib/vendor-journey/assist";
import { isValidAbn } from "@/lib/abn";
import { businessEmailVerifyEnabled, EMAIL_CODE_PATTERN, hashEmailCode, maskEmail, newEmailCode } from "@/lib/vendor-journey/business-email";
import { normaliseCode, newOwnershipCode, OWNERSHIP_CODE_PATTERN } from "@/lib/vendor-journey/ownership";
import { approvedPackages, instagramHandle, parseDraft, preparedQuoteProfile, readyToSave, websiteUrl, worthSaving, type ListingDraft } from "@/lib/vendor-journey/draft";
import {
  clearDraftCookie,
  draftExpiry,
  draftForAccount,
  draftFromCookie,
  draftsDb,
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

/** The signed-in account, if any, with whether its email is verified. */
async function currentAccount() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user ? { id: user.id, email: user.email ?? null, emailVerified: !!user.email_confirmed_at } : null;
  } catch {
    return null;
  }
}

/** Source and campaign for a new draft: the builder page's own link tags, else the cookies. */
async function draftTags(pageParams: unknown) {
  const params = parseSourceParams(pageParams);
  const page = params ? { source: sourceFromParams(params), campaign: campaignFromParams(params) } : null;
  return resolveFoundingTags(page, { source: await foundingSourceFromCookie(), campaign: await foundingCampaignFromCookie() });
}

/**
 * Save (or create) the server copy of the draft. Called when a step is
 * finished. `pageParams` are the builder URL's link tags (src, utm_content…),
 * so the post is credited even when the in-app browser lost the cookie.
 */
export async function saveListingDraft(input: unknown, visitorId?: string, pageParams?: unknown): Promise<DraftSaveState> {
  const draft = parseDraft(input);
  const now = new Date().toISOString();
  if (!worthSaving(draft)) return { ok: true, savedAt: now, onServer: false };
  const db = draftsDb();
  if (!db) return { ok: true, savedAt: now, onServer: false };

  // This browser's draft, else (signed in, verified, on another browser) the
  // draft linked to their account, so editing here doesn't fork a copy.
  const cookieDraft = await draftFromCookie();
  const account = cookieDraft ? null : await currentAccount();
  const existing = cookieDraft ?? (account ? await draftForAccount(account) : null);
  if (existing) {
    const { error } = await db
      .from("vendor_listing_drafts")
      // A prepared draft's expiry is set by our team; a link holder can't extend it.
      .update({ data: draft, updated_at: now, ...(existing.row.origin === "self" && { expires_at: draftExpiry() }) })
      .eq("id", existing.row.id)
      .is("claimed_at", null);
    if (error) return { ok: false, error: "We couldn't save to our server. Your answers are still saved on this device." };
    return { ok: true, savedAt: now, onServer: true };
  }

  if (!(await checkRateLimit("listingDraftIp", await clientIp()))) return { ok: false, error: RATE_LIMIT_ERROR };
  const { token, hash } = newDraftToken();
  const tags = await draftTags(pageParams);
  const { error } = await db.from("vendor_listing_drafts").insert({
    token_hash: hash,
    origin: "self",
    data: draft,
    source: tags.source,
    campaign: tags.campaign,
    visitor_id: visitorIdOk(visitorId),
    expires_at: draftExpiry(),
    // Started while signed in: it already belongs to this account.
    ...(account?.id ? { pending_user_id: account.id, pending_at: now } : {}),
  });
  if (error) {
    console.error("[vendor-journey] draft insert failed:", error.message);
    return { ok: false, error: "We couldn't save to our server. Your answers are still saved on this device." };
  }
  await setDraftCookie(token);
  await recordFunnelEvent("draft_saved", { visitorId: visitorIdOk(visitorId), source: tags.source, campaign: tags.campaign });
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
  // A draft our team prepared keeps the owner details it was prepared with.
  if (existing.row.origin !== "self") return { ok: false, message: "This listing was prepared for you. Use the link we sent you to come back to it." };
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
    .eq("origin", "self")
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

/**
 * Claim link from our team: open the draft on this browser. Either a draft
 * we prepared with the owner's permission (assisted), or the owner's own
 * draft that was stranded on another browser (self), re-linked by an admin.
 * Opening it only puts it on this browser; saving still needs a verified
 * account, an ABN and the agreement.
 */
export async function openClaimLink(token: string) {
  // Same bookkeeping as the three-screen claim's confirmClaimLink.
  if (!(await markClaimLinkOpened(token, { allowSelf: true }))) redirect("/become-a-vendor?link=expired");
  redirect("/become-a-vendor/start?review=1");
}

/**
 * Start again: forget this browser's draft, and unlink any draft from the
 * signed-in account so it doesn't come back on the next visit (the server
 * copy expires on its own).
 */
export async function forgetDraft() {
  await clearDraftCookie();
  const account = await currentAccount();
  const db = draftsDb();
  if (account?.id && db) {
    await db.from("vendor_listing_drafts").update({ pending_user_id: null, pending_at: null }).eq("pending_user_id", account.id).is("claimed_at", null);
  }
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
/**
 * Saves this browser's (or this verified email's) draft as the signed-in
 * vendor's private listing: the claim reservation, the listing, the links
 * and the extras. Returns where to go next. Shared by the Save screen and,
 * for claim-first, by /become-a-vendor/continue once the vendor ticked the
 * Vendor Service Agreement on the claim page (createVendorListing records it).
 */
export async function saveClaimedDraft(input: unknown, linkToken?: string): Promise<{ to: string } | { error: string }> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the form and try again." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { error: "Log in to save your listing." };
  if (!user.email_confirmed_at) return { error: "Confirm your email address first. We sent you a code when you signed up." };

  const pending = await pendingDraftFor({ id: user.id, email: user.email, emailVerified: true }, linkToken);
  if (!pending) return { error: "We couldn't find your draft. It may have expired; start again from Become a vendor." };
  const { row, draft } = pending;
  if (!readyToSave(draft)) return { error: "A few questions are still unanswered. Go back to your draft to finish them." };

  // On another browser the source cookie is usually gone: the draft
  // remembers where its owner came from.
  const cookieSource = await foundingSourceFromCookie();
  const draftSource = isFoundingSource(row.source) ? row.source : null;

  // Check what we can BEFORE claiming, so a typo doesn't hold the claim.
  // (Workstream B: an empty ABN is allowed when it's deferred to the finish page.)
  const abnDeferred = claimSaveBeforeAbn() && !parsed.data.abn.replace(/\s/g, "");
  if (!abnDeferred && !isValidAbn(parsed.data.abn)) return { error: "Enter a valid 11-digit ABN. You can check it at abr.business.gov.au." };
  // A fresh tick, or the current version already on file (checked here, on
  // the server). Never asked twice for the same version.
  const agreementOnFile = parsed.data.acceptedVendorAgreement !== true && (await vendorAgreementOnFile(supabase));
  if (parsed.data.acceptedVendorAgreement !== true && !agreementOnFile) return { error: "Please agree to the Vendor Service Agreement to save your listing." };

  // 1. Claim it in the database (reserve_listing_draft, migration
  //    20261201100000): row-locked, single use, bound to the link this browser
  //    holds (a replaced or revoked link stops working), one open claim per
  //    account, and idempotent for the same user. The database also decides
  //    how ownership is proven. The app never releases a claim: a parallel
  //    request might still be creating the listing. A retry resumes it; an
  //    abandoned one is released by the database after 2 hours.
  const db = draftsDb();
  if (!db) return { error: "Saving isn't available right now. Try again shortly." };
  const reserve = async () => {
    const { data, error } = await db.rpc("reserve_listing_draft", {
      p_draft_id: row.id,
      p_user_id: user.id,
      p_user_email: user.email,
      p_token_hash: pending.tokenHash,
      p_code: newOwnershipCode(),
    });
    if (error) console.error("[vendor-journey] claim failed:", error.message);
    return error ? null : ((data as { status: string }[] | null)?.[0]?.status ?? "not_found");
  };
  const claim = await reserve();
  if (!claim) return { error: "We couldn't save your listing just now. Please try again." };
  if (claim === "saved") {
    // Saved on an earlier attempt (the reply was lost): finish the extras.
    await finishSavedListing(supabase, row, draft, parsed.data.photoHelp);
    await clearDraftCookie();
    return { to: FINISH_PATH };
  }
  if (claim === "has_listing") return { to: "/vendor-dashboard" };
  if (claim !== "claimed" && claim !== "resumed") return { error: CLAIM_ERRORS[claim] ?? CLAIM_ERRORS.not_found };

  // Founding place first (same RPC as the claim page). Never blocks saving.
  try {
    const source = cookieSource ?? draftSource ?? (row.origin === "assisted" ? "direct_outreach" : "direct");
    const { data: founding } = await supabase.rpc("claim_founding_vendor_place", { p_source: source });
    // Which link brought them, as on the claim page (outreach workers are
    // credited by it): the cookie, else the tag the draft remembered.
    const claimed = founding?.[0];
    if (claimed?.created) await recordApplicationCampaign(claimed.application_id, (await foundingCampaignFromCookie()) ?? row.campaign);
  } catch (e) {
    console.error("[vendor-journey] founding claim failed:", e instanceof Error ? e.message : e);
  }

  // 2. Create the listing. The database links it to the claim in the same
  //    transaction (trigger), so the ownership gate can always find it. On an
  //    error the claim stays held by this account; trying again resumes it.
  const result = await createVendorListing(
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
    // Workstream B: the ABN can wait for the finish page (DB-gated on submit/approval).
    { acceptedVendorAgreement: parsed.data.acceptedVendorAgreement || agreementOnFile, agreementOnFile, deferAbn: claimSaveBeforeAbn() }
  );
  if ("error" in result) return { error: result.error };
  if ("existing" in result) return { to: "/vendor-dashboard" };
  // The claim must now read as saved (linked to this listing). If not, say so loudly:
  // the approval gate still blocks every listing of this account by claimant.
  if ((await reserve()) !== "saved") console.error("[vendor-journey] listing created but claim not linked", row.id);

  // Signed up with exactly the trusted business email (the sign-up code already
  // proved they read its mail): the database verifies ownership if, and only
  // if, that address is trusted (business_email_trust). Off until migrated.
  if (row.origin === "assisted" && businessEmailVerifyEnabled() && user.email_confirmed_at) {
    const { error } = await db.rpc("verify_by_business_email_login", { p_user_id: user.id, p_login_email: user.email });
    if (error) console.error("[vendor-journey] business email login check failed:", error.message);
  }

  // 3. Extras (packages, photo help). Idempotent, so a retry finishes them.
  await finishSavedListing(supabase, row, draft, parsed.data.photoHelp);
  await clearDraftCookie();
  await recordFunnelEvent(
    "listing_created",
    cookieSource ? { detail: row.origin } : { detail: row.origin, source: draftSource, campaign: draftSource ? row.campaign : null }
  );
  return { to: FINISH_PATH };
}

export async function saveDraftAsListing(input: unknown): Promise<SaveListingState> {
  const res = await saveClaimedDraft(input);
  if ("error" in res) return { error: res.error };
  redirect(res.to);
}

const CLAIM_ERRORS: Record<string, string> = {
  other_claim: "You're already claiming another listing with this account. Finish that one first, or email hello@evntlyapp.com.",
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
  // Quote-priced: copy the quote details we prepared (services, what they
  // need to quote) so they can submit without a priced package. Only into an
  // empty quote profile, as the owner (save_quote_profile checks it's theirs).
  // Reply time is theirs to choose, so it stays empty for the finish page.
  const quote = preparedQuoteProfile(draft);
  if (quote && quoteProfileEnabled()) {
    const { data: current } = await supabase.from("service_providers").select("quote_services, quote_needs").eq("id", providerId).maybeSingle();
    const existing = current as { quote_services?: string[] | null; quote_needs?: string | null } | null;
    if (!existing?.quote_services?.length && !existing?.quote_needs) {
      const { error } = await (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>)(
        "save_quote_profile",
        { p_provider_id: providerId, p_services: quote.services, p_needs: quote.needs, p_reply_hours: null, p_range_min: null, p_range_max: null, p_display: "quote" }
      );
      if (error) console.error("[vendor-journey] prepared quote profile not copied:", error.message);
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

export type OwnershipCodeState = { ok?: boolean; error?: string } | null;

/**
 * The claimant types the code we sent to their business's own Instagram,
 * Facebook or website email. Checked in the database (5 tries).
 */
export async function submitOwnershipCode(_: OwnershipCodeState, form: FormData): Promise<OwnershipCodeState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Log in again to continue." };
  if (!(await checkRateLimit("ownershipCode", user.id))) return { error: RATE_LIMIT_ERROR };
  const code = normaliseCode(String(form.get("code") ?? ""));
  if (!OWNERSHIP_CODE_PATTERN.test(code)) return { error: "Codes look like EV-K7M2PQ: 6 letters and numbers after EV-." };
  const db = draftsDb();
  if (!db) return { error: "Checking isn't available right now. Try again shortly." };
  const { data, error } = await db.rpc("verify_ownership_code", { p_user_id: user.id, p_code: code });
  if (error) {
    console.error("[vendor-journey] code check failed:", error.message);
    return { error: "We couldn't check the code just now. Please try again." };
  }
  if (data === "verified") {
    revalidatePath(FINISH_PATH);
    return { ok: true };
  }
  if (data === "locked") return { error: "Too many tries. We'll check it with you ourselves: reply in the chat where we messaged you." };
  if (data === "none") return { error: "There's nothing waiting for a code on this account." };
  if (data === "not_sent") return { error: "We haven't sent your code yet. It'll arrive in your business's own Instagram, Facebook or website email shortly." };
  if (data === "expired") return { error: "That code has expired. Reply in the chat where we messaged you and we'll send a new one." };
  return { error: "That code doesn't match. Check the message we sent to your business's Instagram, Facebook or website email." };
}

export type BusinessEmailState = { sent?: string; ok?: boolean; error?: string } | null;

/**
 * Send a one-time code to the TRUSTED business email of the claim this account
 * holds. The database refuses unless the address is trusted, the claim isn't
 * locked and fewer than 3 codes were sent. Only the hash is stored.
 */
export async function requestBusinessEmailCode(): Promise<BusinessEmailState> {
  if (!businessEmailVerifyEnabled()) return { error: "This option isn't available yet." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Log in again to continue." };
  if (!(await checkRateLimit("ownershipCode", user.id))) return { error: RATE_LIMIT_ERROR };
  const db = draftsDb();
  if (!db) return { error: "This isn't available right now. Try again shortly." };
  const code = newEmailCode();
  const { data, error } = await db.rpc("start_business_email_challenge", { p_user_id: user.id, p_code_hash: hashEmailCode(code) });
  if (error) {
    console.error("[vendor-journey] business email challenge failed:", error.message);
    return { error: "We couldn't send the code just now. Please try again." };
  }
  const r = (data as { status: string; email: string | null }[] | null)?.[0];
  if (r?.status === "too_many") return { error: "We've already sent 3 codes. Use the latest one, or we'll check it with you ourselves." };
  if (r?.status === "locked") return { error: "Too many tries. We'll confirm it with you ourselves." };
  if (r?.status !== "sent" || !r.email) return { error: "We'll confirm this one with you ourselves." };
  await sendEmail({
    to: r.email,
    subject: `Your Evntly verification code: ${code}`,
    heading: "Confirm this is your business",
    lines: [
      `Someone is claiming the free Evntly listing for your business and asked us to send a code to this address. If that's you, enter ${code} on your Evntly listing page. It works for 30 minutes.`,
      "If it wasn't you, ignore this email: nothing changes without the code. Never share it with anyone.",
    ],
    // Signed-in only: the claimant enters the code on their own finish page.
    cta: { label: "Enter the code", path: FINISH_PATH },
    footer: "You're getting this one email because someone asked to verify your business on Evntly. We won't email this address again unless you reply.",
  });
  return { sent: maskEmail(r.email) };
}

export async function submitBusinessEmailCode(_: BusinessEmailState, form: FormData): Promise<BusinessEmailState> {
  if (!businessEmailVerifyEnabled()) return { error: "This option isn't available yet." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Log in again to continue." };
  if (!(await checkRateLimit("ownershipCode", user.id))) return { error: RATE_LIMIT_ERROR };
  const code = String(form.get("code") ?? "").replace(/[\s-]/g, "");
  if (!EMAIL_CODE_PATTERN.test(code)) return { error: "The code is 6 digits." };
  const db = draftsDb();
  if (!db) return { error: "Checking isn't available right now. Try again shortly." };
  const { data, error } = await db.rpc("verify_business_email_code", { p_user_id: user.id, p_code_hash: hashEmailCode(code) });
  if (error) {
    console.error("[vendor-journey] business email code check failed:", error.message);
    return { error: "We couldn't check the code just now. Please try again." };
  }
  if (data === "verified") {
    revalidatePath(FINISH_PATH);
    return { ok: true };
  }
  if (data === "expired") return { error: "That code has expired. Send a new one." };
  if (data === "locked") return { error: "Too many tries. We'll confirm it with you ourselves." };
  if (data === "untrusted") return { error: "We'll confirm this one with you ourselves." };
  if (data === "none") return { error: "There's nothing waiting for a code on this account." };
  if (data === "not_sent") return { error: "We haven't sent your code yet. It'll arrive in your business's own Instagram, Facebook or website email shortly." };
  if (data === "expired") return { error: "That code has expired. Reply in the chat where we messaged you and we'll send a new one." };
  return { error: "That code doesn't match. Check the latest email we sent." };
}
