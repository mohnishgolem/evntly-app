import { hasQuoteProfile } from "@/lib/listing-completion";
import { cache } from "react";
import { priceSummary } from "@/lib/pricing-model";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { countGenuineLiveListings, pickProofListings } from "@/lib/founding/live-count";
import { getCurrentUser } from "@/lib/data/user";
import { profileChecklist, type ChecklistItem } from "@/lib/profile-completeness";

export type FoundingPlaces = { capacity: number; approved: number; remaining: number };

/** Real counts from the database; null if the beta tables aren't deployed yet. */
export const getFoundingPlaces = cache(async function getFoundingPlaces(): Promise<FoundingPlaces | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("founding_vendor_places");
  if (error || !data?.[0]) {
    if (error) console.warn("[founding] places unavailable:", error.message);
    return null;
  }
  const row = data[0];
  return { capacity: Number(row.capacity), approved: Number(row.approved), remaining: Number(row.remaining) };
});

/**
 * How many genuine vendors have a live listing, shown on the founding page as
 * proof that real Sydney vendors are already on Evntly. Same rule as the
 * acquisition reports (isTestVendorAccount): no samples, admins, team/QA
 * accounts or QA/TEST listings, and no listing whose owner is suspended.
 * Runs on the server with the service role because owner details aren't
 * public; only the number leaves the server. Null on any error, so the line
 * is simply left out.
 */
export const getLiveVendorCount = cache(async function getLiveVendorCount(): Promise<number | null> {
  const admin = createAdminClient();
  if (!admin) return null;
  const { data: listings, error } = await admin
    .from("service_providers")
    .select("name, owner_user_id, is_demo")
    .eq("status", "approved")
    .eq("is_demo", false);
  if (error || !listings) {
    if (error) console.warn("[founding] live vendor count unavailable:", error.message);
    return null;
  }
  const ownerIds = [...new Set(listings.map((l) => l.owner_user_id).filter((id): id is string => !!id))];
  if (!ownerIds.length) return 0;
  const [{ data: owners, error: ownersError }, { data: applications, error: appsError }] = await Promise.all([
    // Suspended owners are filtered out here, so their listings find no owner and aren't counted.
    admin.from("users").select("id, role, email").in("id", ownerIds).is("suspended_at", null),
    admin.from("beta_applications").select("user_id, campaign").in("user_id", ownerIds),
  ]);
  if (ownersError || appsError || !owners) return null;
  return countGenuineLiveListings(listings, owners, applications ?? []);
});

export type ProofListing = { id: string; name: string; category: string; city: string | null; avatarUrl: string };

/**
 * Up to three real, complete listings for the "already on Evntly" strip of
 * the proof-first landing variant (onboarding review item 3). Same genuine
 * rules as the live count, plus complete (3 photos, an active package). Only
 * public listing details leave the server. Empty on any error.
 */
export const getProofListings = cache(async function getProofListings(): Promise<ProofListing[]> {
  const admin = createAdminClient();
  if (!admin) return [];
  const { data: listings, error } = await admin
    .from("service_providers")
    .select("id, name, service_type, city, avatar_url, owner_user_id, is_demo")
    .eq("status", "approved")
    .eq("is_demo", false)
    .not("avatar_url", "is", null)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error || !listings?.length) return [];
  const ids = listings.map((l) => l.id);
  const ownerIds = [...new Set(listings.map((l) => l.owner_user_id).filter((id): id is string => !!id))];
  if (!ownerIds.length) return [];
  const [{ data: owners }, { data: applications }, { data: photos }, { data: packages }] = await Promise.all([
    admin.from("users").select("id, role, email").in("id", ownerIds).is("suspended_at", null),
    admin.from("beta_applications").select("user_id, campaign").in("user_id", ownerIds),
    admin.from("portfolio_items").select("provider_id").in("provider_id", ids),
    admin.from("vendor_packages").select("provider_id").in("provider_id", ids).eq("active", true),
  ]);
  if (!owners) return [];
  return pickProofListings(listings, owners, applications ?? [], { photos: photos ?? [], packages: packages ?? [] }).map((l) => ({
    id: l.id,
    name: l.name,
    category: l.service_type,
    city: l.city,
    avatarUrl: l.avatar_url!,
  }));
});

export type FoundingApplicationStatus = "started" | "submitted" | "approved" | "needs_changes" | "rejected" | "withdrawn";

export type MyFoundingStatus = {
  application: {
    id: string;
    status: FoundingApplicationStatus;
    source: string;
    admin_note: string | null;
    submitted_at: string | null;
    decided_at: string | null;
  } | null;
  listing: { id: string; name: string; status: string | null } | null;
  checklist: ChecklistItem[];
};

/** The signed-in user's application, listing and listing checklist. Null when signed out. */
export const getMyFoundingStatus = cache(async function getMyFoundingStatus(): Promise<MyFoundingStatus | null> {
  const session = await getCurrentUser();
  if (!session) return null;
  const supabase = await createClient();

  const [{ data: application }, { data: listing }] = await Promise.all([
    supabase
      .from("beta_applications")
      .select("id, status, source, admin_note, submitted_at, decided_at, provider_id")
      .eq("user_id", session.user.id)
      .maybeSingle(),
    supabase
      .rpc("my_service_providers")
      .select("id, name, status, bio, abn, locations_serviced, event_types, created_at, pricing_model, quote_services, quote_needs, quote_reply_hours")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);

  let checklist: ChecklistItem[] = [];
  if (listing) {
    const [{ count: photoCount }, { count: packageCount }] = await Promise.all([
      supabase.from("portfolio_items").select("id", { count: "exact", head: true }).eq("provider_id", listing.id),
      supabase.from("vendor_packages").select("id", { count: "exact", head: true }).eq("provider_id", listing.id).eq("active", true),
    ]);
    checklist = profileChecklist({ ...listing, photoCount: photoCount ?? 0, packageCount: packageCount ?? 0, quoteProfile: hasQuoteProfile(listing) });
  }

  return {
    application: application
      ? { ...application, status: application.status as FoundingApplicationStatus }
      : null,
    listing: listing ? { id: listing.id, name: listing.name, status: listing.status } : null,
    checklist,
  };
});

export type SampleListing = { name: string; category: string; city: string | null; avatarUrl: string; priceSummary: string | null };

/**
 * One of Evntly's own sample (demo) listings with a photo, preferring the
 * given category, to show vendors what a listing card looks like. Always
 * labelled "Sample listing" where it's shown; never presented as a real vendor.
 */
export const getSampleListing = cache(async function getSampleListing(category: string | null): Promise<SampleListing | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("service_providers")
    .select("name, service_type, city, avatar_url, hourly_rate, pricing_model, base_price")
    .eq("status", "approved")
    .eq("is_demo", true)
    .not("avatar_url", "is", null)
    .order("created_at")
    .limit(20);
  if (error || !data?.length) return null;
  const pick = data.find((v) => v.service_type === category) ?? data.find((v) => v.service_type === "photographer") ?? data[0];
  if (!pick.avatar_url) return null;
  return {
    name: pick.name,
    category: pick.service_type,
    city: pick.city,
    avatarUrl: pick.avatar_url,
    priceSummary: priceSummary(pick),
  };
});
