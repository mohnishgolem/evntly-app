import type { MetadataRoute } from "next";
import { createClient } from "@/lib/supabase/server";
import { BUNDLES_PUBLIC, LAUNCH_CATEGORIES, SITE_URL } from "@/lib/config";
import { helpArticles } from "@/lib/help/content";
import { categoryPageEntries } from "@/lib/seo";
import { priceGuideCategories, priceGuidePath } from "@/lib/price-guide";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const supabase = await createClient();

  const [{ data: vendors }, { data: bundles }] = await Promise.all([
    supabase
      .from("service_providers")
      .select("id, name, updated_at, service_type, is_demo, pricing_model, hourly_rate, base_price, price_display, price_from, public_range_min, public_range_max, min_booking_hours")
      .eq("status", "approved")
      .eq("is_demo", false)
      .in("service_type", LAUNCH_CATEGORIES),
    BUNDLES_PUBLIC
      ? supabase.from("combined_packages").select("id, updated_at").eq("status", "active")
      : Promise.resolve({ data: [] as { id: string; updated_at: string | null }[] }),
  ]);

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: SITE_URL, changeFrequency: "daily", priority: 1 },
    { url: `${SITE_URL}/explore`, changeFrequency: "daily", priority: 0.9 },
    ...(BUNDLES_PUBLIC ? [{ url: `${SITE_URL}/bundles`, changeFrequency: "daily" as const, priority: 0.7 }] : []),
    { url: `${SITE_URL}/plan`, changeFrequency: "weekly", priority: 0.6 },
    // /vendor-signup now redirects to the builder; the landing page is the entry.
    { url: `${SITE_URL}/become-a-vendor`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE_URL}/founding-vendors`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE_URL}/how-it-works`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE_URL}/help`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE_URL}/help/customers`, changeFrequency: "monthly", priority: 0.4 },
    { url: `${SITE_URL}/help/vendors`, changeFrequency: "monthly", priority: 0.4 },
    ...helpArticles({ paymentsEnabled: false }).map((a) => ({
      url: `${SITE_URL}/help/articles/${a.slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.3,
    })),
    { url: `${SITE_URL}/terms`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/privacy-policy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/cancellation-refund-dispute-policy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/vendor-agreement`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/legal`, changeFrequency: "yearly", priority: 0.2 },
  ];

  const vendorRoutes: MetadataRoute.Sitemap = (vendors ?? []).map((v) => ({
    url: `${SITE_URL}/vendor/${v.id}`,
    lastModified: v.updated_at ?? undefined,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  const bundleRoutes: MetadataRoute.Sitemap = (bundles ?? []).map((b) => ({
    url: `${SITE_URL}/bundles/${b.id}`,
    lastModified: b.updated_at ?? undefined,
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  // Category landing pages that have at least one listing (empty ones are
  // noindex, so listing them would only waste crawl budget).
  const categoryRoutes: MetadataRoute.Sitemap = categoryPageEntries(vendors ?? []).map((c) => ({
    url: `${SITE_URL}${c.path}`,
    lastModified: c.lastModified,
    changeFrequency: "daily",
    priority: 0.85,
  }));

  // Price guides exist only where enough listings show a price.
  const ids = (vendors ?? []).map((v) => v.id);
  const { data: packages } = ids.length
    ? await supabase
        .from("vendor_packages")
        .select("provider_id, price_cents, included_hours")
        .in("provider_id", ids)
        .eq("active", true)
    : { data: [] };
  const priceGuideRoutes: MetadataRoute.Sitemap = priceGuideCategories(vendors ?? [], packages ?? []).map((c) => ({
    url: `${SITE_URL}${priceGuidePath(c)}`,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  return [...staticRoutes, ...categoryRoutes, ...priceGuideRoutes, ...vendorRoutes, ...bundleRoutes];
}
