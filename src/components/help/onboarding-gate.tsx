import { getCurrentUser } from "@/lib/data/user";
import { getLegalStatus } from "@/lib/legal/status";
import { getPaymentsStatus } from "@/lib/payments/server";
import { shouldAutoStartOnboarding } from "@/lib/onboarding";
import { OnboardingWalkthrough } from "@/components/help/onboarding-walkthrough";
import { cookies } from "next/headers";
import { BOOK_INTENT_COOKIE } from "@/lib/booking-intent";
import { createClient } from "@/lib/supabase/server";

// Mounts the walkthrough for signed-in customers and vendors. It opens on
// its own only for accounts created after it shipped that haven't finished
// or skipped it; everyone else only sees it when they replay it from
// Help & Guides. Admins don't get one.
export async function OnboardingGate() {
  const session = await getCurrentUser();
  if (!session) return null;
  const profileRole = session.profile?.role;
  if (profileRole === "admin") return null;
  const role = profileRole === "vendor" || session.user.user_metadata.role === "vendor" ? "vendor" : "customer";

  // Same cached call LegalGate makes on this request.
  const legal = await getLegalStatus();
  // Back from sign-up to a vendor's booking form (the one-shot book intent
  // cookie, sent only to that vendor's page): let them finish the request;
  // the tour opens on their next page instead.
  const finishingBooking = (await cookies()).get(BOOK_INTENT_COOKIE)?.value === "1";
  const candidate =
    !finishingBooking &&
    shouldAutoStartOnboarding({
      accountCreatedAt: session.profile?.created_at,
      metadata: session.user.user_metadata,
      legalOutstanding: legal?.outstanding.length ?? 0,
    });
  // A new vendor still claiming or building their listing: the 7-step tour
  // covered the save screen (claim-path QA, 2 Dec). It opens once a listing
  // is saved (the finish page is quiet too, so in practice the dashboard).
  // Only looked up when the tour would otherwise open.
  let vendorWithoutListing = false;
  if (candidate && role === "vendor") {
    const supabase = await createClient();
    const { data: listing } = await supabase.rpc("my_service_providers").select("id").limit(1).maybeSingle();
    vendorWithoutListing = !listing;
  }
  const autoStart = candidate && !vendorWithoutListing;
  // Only new accounts need this up front; a replay from Help & Guides
  // passes the current value along with it.
  const paymentsEnabled = autoStart ? (await getPaymentsStatus()).enabled : false;

  return <OnboardingWalkthrough userId={session.user.id} role={role} autoStart={autoStart} paymentsEnabled={paymentsEnabled} />;
}
