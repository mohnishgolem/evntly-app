import "server-only";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { geocodeSuburb, isInAustralia } from "@/lib/geocode";
import { isValidAbn, normalizeAbn } from "@/lib/abn";
import { isLaunchCategory } from "@/lib/config";
import { VENDOR_DOCUMENTS } from "@/lib/legal/versions";
import { friendlyLegalError } from "@/lib/legal/status";
import { pricingColumns, type PricingDraft } from "@/lib/pricing-model";

// Creating a vendor's listing, shared by the listing form (/vendor-signup)
// and saving a private draft (/become-a-vendor/save). Every check the form
// always had stays here, in one place:
//   * signed in;
//   * a launch category;
//   * a valid ABN (Vendor Service Agreement s3), unless the caller defers
//     it (claim flow, CLAIM_SAVE_BEFORE_ABN): the database then refuses to
//     submit or approve the listing until it has one (20261203090000);
//   * the Vendor Service Agreement accepted, recorded before the listing
//     exists (the database refuses new listings without it);
//   * one listing per account;
//   * saved as a DRAFT: it goes to review only from the finish page once it
//     has photos and a package, and is public only after an admin approves.
//
// Not a server action module on purpose: callers are server actions that
// have already decided the input is the caller's own.

export type NewListing = PricingDraft & {
  businessName: string;
  bio: string;
  serviceType: string;
  city: string;
  latitude?: number | null;
  longitude?: number | null;
  locationsServiced: string[];
  eventTypes: string[];
  phone?: string;
  abn?: string;
  gstRegistered?: boolean;
  socialLink?: string | null;
};

type Supabase = Awaited<ReturnType<typeof createClient>>;

// providerId is null only if the new row couldn't be read back; the listing
// was still created, so callers carry on (it shows on the dashboard).
export type CreateListingResult = { error: string } | { existing: true } | { providerId: string | null };

/** Coordinates the form already has (the suburb picker), if they're in Australia. */
function givenCoordinates(d: NewListing) {
  const { latitude, longitude } = d;
  return latitude != null && longitude != null && isInAustralia(latitude, longitude) ? { latitude, longitude } : null;
}

/**
 * Without coordinates from the form, the suburb is geocoded AFTER the
 * response (it's an external call, the slowest part of saving). The listing
 * is saved with no coordinates meanwhile, exactly what a failed lookup always
 * left, and only rows still without coordinates are filled in. Falls back to
 * running inline where after() isn't available (tests, scripts).
 */
function geocodeLater(supabase: Supabase, ownerId: string, providerId: string | null, city: string) {
  const work = async () => {
    try {
      const place = await geocodeSuburb(city);
      if (!place) return;
      let q = supabase.from("service_providers").update({ latitude: place.latitude, longitude: place.longitude }).eq("owner_user_id", ownerId).is("latitude", null);
      if (providerId) q = q.eq("id", providerId);
      const { error } = await q;
      if (error) console.error("[listing] background geocode not saved:", error.message);
    } catch (e) {
      console.error("[listing] background geocode failed:", e instanceof Error ? e.message : e);
    }
  };
  try {
    after(work);
  } catch {
    return work();
  }
}

export async function createVendorListing(
  supabase: Supabase,
  user: { id: string; email?: string | null },
  draft: NewListing,
  // agreementOnFile: accepted earlier (current version, server-checked): don't record it again.
  agreement: { acceptedVendorAgreement: boolean; agreementOnFile?: boolean; deferAbn?: boolean }
): Promise<CreateListingResult> {
  if (!user.email) return { error: "You need to be logged in to list a business." };
  if (!isLaunchCategory(draft.serviceType)) return { error: "Pick one of the listed categories." };
  const abn = normalizeAbn(draft.abn);
  const abnMissingOk = agreement.deferAbn === true && !abn;
  if (!abnMissingOk && (!abn || !isValidAbn(abn))) return { error: "Enter a valid 11-digit ABN. You can check it at abr.business.gov.au." };
  if (agreement.acceptedVendorAgreement !== true) {
    return { error: "Please agree to the Vendor Service Agreement to submit your listing." };
  }
  const pricing = pricingColumns(draft);
  if ("error" in pricing) return { error: pricing.error };

  const { data: existing } = await supabase.rpc("my_service_providers").select("id").limit(1).maybeSingle();
  if (existing) return { existing: true };

  const { error: legalError } = agreement.agreementOnFile
    ? { error: null }
    : await supabase.rpc("record_legal_acceptance", {
    p_documents: [...VENDOR_DOCUMENTS],
    p_context: "vendor_onboarding",
    });
  if (legalError) return { error: "We couldn't record your agreement. Please try again." };

  const given = givenCoordinates(draft);
  const { error } = await supabase.from("service_providers").insert({
    owner_email: user.email,
    name: draft.businessName,
    bio: draft.bio || null,
    service_type: draft.serviceType,
    ...pricing,
    city: draft.city || null,
    latitude: given?.latitude ?? null,
    longitude: given?.longitude ?? null,
    locations_serviced: draft.locationsServiced,
    event_types: draft.eventTypes,
    phone: draft.phone || null,
    abn: abn || null,
    gst_registered: !!abn && !!draft.gstRegistered,
    ...(draft.socialLink ? { social_link: draft.socialLink } : {}),
    // Forced to "draft" by the database for vendors; set here to match.
    status: "draft",
    available: true,
  });
  if (error) return { error: friendlyLegalError(error.message) };

  // Keep nav routing in sync (a customer account that lists a business).
  await supabase.from("users").update({ role: "vendor" }).eq("id", user.id);

  let providerId: string | null = null;
  try {
    const { data: created } = await supabase.rpc("my_service_providers").select("id").limit(1).maybeSingle();
    providerId = (created?.id as string | undefined) ?? null;
  } catch {
    providerId = null;
  }
  if (!given && draft.city) await geocodeLater(supabase, user.id, providerId, draft.city);
  return { providerId };
}
