import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { LAUNCH_CATEGORIES, LAUNCH_CITY, isLaunchCategory } from "@/lib/config";
import { PUBLIC_VENDOR_COLUMNS } from "@/lib/vendor-columns";
import { PORTFOLIO_COLUMNS, REVIEW_COLUMNS } from "@/lib/public-columns";
import { sampleListingsHidden } from "@/lib/sample-listings";
import { cleanSearchTerm } from "@/lib/search-term";

export async function getFeaturedVendors(limit = 8) {
  const supabase = await createClient();
  let query = supabase
    .from("service_providers")
    .select(PUBLIC_VENDOR_COLUMNS)
    .eq("status", "approved")
    .in("service_type", LAUNCH_CATEGORIES);
  if (sampleListingsHidden()) query = query.eq("is_demo", false);
  const { data } = await query
    // Real vendors before sample listings, then founding vendors, then
    // newest. Rating isn't a useful default until there are real reviews.
    .order("is_demo", { ascending: true })
    .order("founding_vendor", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .order("id")
    .limit(limit);

  return data ?? [];
}

export type VendorFilters = {
  q?: string;
  category?: string;
  eventType?: string;
  minPrice?: number;
  maxPrice?: number;
};

export async function searchVendors(filters: VendorFilters = {}) {
  const supabase = await createClient();
  let query = supabase
    .from("service_providers")
    .select(PUBLIC_VENDOR_COLUMNS)
    .eq("status", "approved")
    .in("service_type", LAUNCH_CATEGORIES);

  if (sampleListingsHidden()) {
    query = query.eq("is_demo", false);
  }
  if (filters.category) {
    query = query.eq("service_type", filters.category);
  }
  if (filters.eventType) {
    query = query.contains("event_types", [filters.eventType]);
  }
  const q = cleanSearchTerm(filters.q);
  if (q) {
    // Double-quoted so dots and spaces in the term stay part of the value.
    const like = `"%${q}%"`;
    query = query.or(`name.ilike.${like},description.ilike.${like},city.ilike.${like}`);
  }
  // The price buckets are per hour ("$50–100/hr"), so they match hourly
  // listings only; fixed-price, "from" and quote-only listings have no hourly
  // rate (NULL never matches gte/lte) and appear whenever no bucket is picked.
  if (filters.minPrice != null) {
    query = query.gte("hourly_rate", filters.minPrice);
  }
  if (filters.maxPrice != null) {
    query = query.lte("hourly_rate", filters.maxPrice);
  }

  const { data } = await query
    .order("is_demo", { ascending: true })
    .order("founding_vendor", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .order("id");
  return data ?? [];
}

export async function getVendorById(id: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("service_providers")
    .select(PUBLIC_VENDOR_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  return data;
}

export async function getVendorPortfolio(providerId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("portfolio_items")
    .select(PORTFOLIO_COLUMNS)
    .eq("provider_id", providerId)
    .order("sort_order", { ascending: true, nullsFirst: false })
    // Same tie-break as the listing cover (listing_portfolio_cover_urls).
    .order("created_at")
    .order("id");

  return data ?? [];
}

// Fixed-price packages a vendor sets up under Service & pricing. RLS only
// returns active packages on approved listings to the public.
export async function getVendorPackages(providerId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vendor_packages")
    .select("id, name, description, price_cents, included_hours, extra_hour_cents, inclusions, deposit_percent")
    .eq("provider_id", providerId)
    .eq("active", true)
    .order("sort_order", { ascending: true })
    .order("price_cents", { ascending: true });

  return data ?? [];
}

// Package prices for several listings at once (price guides). Same RLS as
// above: active packages on approved listings only.
export async function getPackagePrices(providerIds: string[]) {
  if (providerIds.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("vendor_packages")
    .select("provider_id, price_cents, included_hours")
    .in("provider_id", providerIds)
    .eq("active", true);

  return data ?? [];
}

export async function getVendorReviews(providerId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("reviews")
    .select(REVIEW_COLUMNS)
    .eq("provider_id", providerId)
    .order("created_at", { ascending: false })
    .order("id");

  return data ?? [];
}

export const launchCity = LAUNCH_CITY;

export type SimilarVendor = {
  id: string;
  name: string;
  hourly_rate: number | null;
  pricing_model: string;
  base_price: number | null;
  city: string | null;
};

/**
 * Up to `limit` approved vendors in a category, founding first then newest —
 * the fallback suggestions when a quote request expires or is declined.
 * Never suggests sample listings: they can't answer a quote request.
 * Takes any client so the cron route (service role) can use it too.
 */
export async function findSimilarVendors(
  client: SupabaseClient<Database>,
  serviceType: string,
  excludeIds: string[] = [],
  limit = 3
): Promise<SimilarVendor[]> {
  if (!isLaunchCategory(serviceType)) return [];
  const { data } = await client
    .from("service_providers")
    .select("id, name, hourly_rate, pricing_model, base_price, city")
    .eq("status", "approved")
    .eq("service_type", serviceType)
    .eq("is_demo", false)
    .order("founding_vendor", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .order("id")
    .limit(limit + excludeIds.length);
  return (data ?? []).filter((v) => !excludeIds.includes(v.id)).slice(0, limit);
}
