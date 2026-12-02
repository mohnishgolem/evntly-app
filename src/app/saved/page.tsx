import type { Metadata } from "next";
import { Illustration } from "@/components/illustration";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { VendorCard } from "@/components/vendor-card";
import { PUBLIC_VENDOR_COLUMNS } from "@/lib/vendor-columns";

export const metadata: Metadata = {
  title: "Saved vendors",
  robots: { index: false, follow: false },
};

export default async function SavedVendorsPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login?next=/saved");

  const savedIds = session.profile?.saved_providers ?? [];
  const supabase = await createClient();
  const { data: vendors } =
    savedIds.length > 0
      ? await supabase.from("service_providers").select(PUBLIC_VENDOR_COLUMNS).in("id", savedIds)
      : { data: [] };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="mb-1 text-2xl font-bold">Saved vendors</h1>
      <p className="mb-6 text-sm text-muted-foreground">Vendors you&apos;ve bookmarked for later.</p>

      {!vendors || vendors.length === 0 ? (
        <div className="surface-raised rounded-card px-6 py-12 text-center">
          <Illustration name="empty-saved" className="mx-auto mb-3 size-28" />
          <p className="mb-1 text-lg font-semibold">No saved vendors yet</p>
          <p className="text-sm text-muted-foreground">
            Tap the heart on any vendor to save them here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
          {vendors.map((v) => (
            <VendorCard key={v.id} vendor={v} saved isAuthenticated />
          ))}
        </div>
      )}
    </div>
  );
}
