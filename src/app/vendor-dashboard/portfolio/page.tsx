import type { Metadata } from "next";
import Link from "next/link";
import { requireVendor } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { PortfolioUploader } from "@/components/portfolio-uploader";
import { DashboardNav } from "@/components/dashboard-nav";
import { PORTFOLIO_COLUMNS } from "@/lib/public-columns";

export const metadata: Metadata = {
  title: "Portfolio",
  robots: { index: false, follow: false },
};

export default async function VendorPortfolioPage() {
  const session = await requireVendor("/vendor-dashboard/portfolio");

  const supabase = await createClient();
  const { data: listing, error: listingError } = await supabase
    .rpc("my_service_providers")
    .select("id, name, created_at")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // A failed lookup must not read as "no listing": that hid a query error
  // from every vendor here until 17 Nov (DJ Valgen: "can't add photos").
  if (listingError) throw new Error(`Couldn't load your listing: ${listingError.message}`);

  if (!listing) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <p className="mb-4 text-muted-foreground">Create your listing first.</p>
        <Link href="/vendor-signup" className="text-sm font-semibold underline underline-offset-2">
          Set up my listing
        </Link>
      </div>
    );
  }

  const { data: items } = await supabase
    .from("portfolio_items")
    .select(PORTFOLIO_COLUMNS)
    .eq("provider_id", listing.id)
    .order("sort_order", { ascending: true, nullsFirst: false })
    // Same tie-break as the listing cover (listing_portfolio_cover_urls).
    .order("created_at")
    .order("id");

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="mb-1 text-2xl font-bold">Portfolio</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        Photos customers see on your {listing.name} listing.
      </p>

      <DashboardNav tabs="vendorListingsTabs" label="Listing sections" />
      <PortfolioUploader providerId={listing.id} userId={session.user.id} items={items ?? []} />
    </div>
  );
}
