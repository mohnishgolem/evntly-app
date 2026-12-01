import type { Metadata } from "next";
import { ListingBuilder } from "@/components/vendor-journey/listing-builder";
import { SourceCookie } from "@/components/founding/source-cookie";
import { campaignFromParams, referralFromParams, sourceFromParams } from "@/lib/founding/sources";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { draftForAccount, draftFromCookie } from "@/lib/vendor-journey/server";
import { passwordlessVendorSignIn } from "@/lib/vendor-journey/paths";

export const metadata: Metadata = {
  title: "Build your listing",
  // A private, per-visitor page: keep it out of search.
  robots: { index: false, follow: false },
};

/** This browser's draft, else (signed in and verified) the draft linked to their account on another browser. */
async function storedDraft(signedIn: boolean) {
  const own = await draftFromCookie();
  if (own || !signedIn) return own;
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  return user ? draftForAccount({ id: user.id, email: user.email, emailVerified: !!user.email_confirmed_at }) : null;
}

export default async function BuildListingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [params, session] = await Promise.all([searchParams, getCurrentUser()]);
  const stored = await storedDraft(!!session);
  const server = stored ? { draft: stored.draft, updatedAt: stored.row.updated_at, origin: stored.row.origin } : null;
  return (
    <>
      {/* Links straight to the builder (Instagram bio, DMs, /founding-vendors) keep their source. */}
      <SourceCookie source={sourceFromParams(params)} referral={referralFromParams(params)} campaign={campaignFromParams(params)} />
      <ListingBuilder
        server={server}
        signedIn={!!session}
        startOnReview={params.review === "1"}
        signInHref={passwordlessVendorSignIn() ? "/become-a-vendor/sign-in" : "/signup?role=vendor"}
      />
    </>
  );
}
