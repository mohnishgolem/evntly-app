import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ListingPreview } from "@/components/vendor-journey/listing-preview";
import { SaveListingForm } from "@/components/vendor-journey/save-listing-form";
import { createClient } from "@/lib/supabase/server";
import { draftFromCookie, pendingDraftFor } from "@/lib/vendor-journey/server";
import { ClaimSteps } from "@/components/vendor-journey/claim-steps";
import { signOutToClaim } from "@/lib/actions/claim-flow";
import { readyToSave } from "@/lib/vendor-journey/draft";
import { vendorAgreementOnFile } from "@/lib/legal/vendor-agreement";
import { claimSaveBeforeAbn, claimThreeScreens, lockedEmailHint, passwordlessVendorSignIn } from "@/lib/vendor-journey/paths";

export const metadata: Metadata = { title: "Save your listing", robots: { index: false, follow: false } };

// Signed-in, verified owner → ABN + agreement → their private draft listing.
export default async function SaveListingPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(passwordlessVendorSignIn() ? "/become-a-vendor/sign-in" : "/signup?role=vendor");

  const { data: existing } = await supabase.rpc("my_service_providers").select("id, status").limit(1).maybeSingle();
  if (existing?.status === "draft") redirect("/vendor-dashboard/finish");
  if (existing) redirect("/vendor-dashboard");

  const verified = !!user.email_confirmed_at;
  const pending = verified ? await pendingDraftFor({ id: user.id, email: user.email, emailVerified: true }) : null;

  if (!verified) {
    return (
      <Shell>
        <h1 className="text-title">Confirm your email first</h1>
        <p className="mt-3 text-muted-foreground">We sent a code to {user.email}. Once it&apos;s confirmed, come back here to save your listing.</p>
      </Shell>
    );
  }
  if (!pending) {
    // The draft on this browser was prepared for another email: say which
    // (masked) and let them switch, instead of "couldn't find your draft"
    // (an owner signed up with another email and built a second listing).
    // Only here, after the link holder signed in with a verified email that
    // doesn't match, and only for an email the owner gave us themselves.
    const onBrowser = await draftFromCookie();
    const lockedTo = lockedEmailHint(onBrowser?.row ?? null);
    if (lockedTo) {
      return (
        <Shell>
          <h1 className="text-title">Use the email we prepared it for</h1>
          <p className="mt-3 text-muted-foreground">
            {onBrowser!.draft.businessName.trim() || "This listing"} was prepared for <span className="font-semibold text-foreground">{lockedTo}</span>. You&apos;re
            signed in as {user.email}. Sign in with {lockedTo} to save it, or email hello@evntlyapp.com if that address has changed.
          </p>
          <form action={signOutToClaim} className="mt-6">
            <Button type="submit" size="lg">Sign in with {lockedTo}</Button>
          </form>
        </Shell>
      );
    }
    return (
      <Shell>
        <h1 className="text-title">We couldn&apos;t find your draft</h1>
        <p className="mt-3 text-muted-foreground">
          Drafts are kept for 30 days, on the device you started on and with the account you created there. You can start
          again (it only takes a few minutes) or use the listing form. If you made an account with a different email, log in
          with that one, or email hello@evntlyapp.com and we&apos;ll help.
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button size="lg" nativeButton={false} render={<Link href="/become-a-vendor/start">Build my listing</Link>} />
          <Button size="lg" variant="raised" nativeButton={false} render={<Link href="/vendor-signup">Use the listing form</Link>} />
        </div>
      </Shell>
    );
  }
  if (!readyToSave(pending.draft, { assisted: pending.row.origin === "assisted" })) redirect("/become-a-vendor/start");
  const abnLater = claimSaveBeforeAbn();

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_380px] lg:py-12">
        <div className="min-w-0">
          <SavedListingFound name={pending.draft.businessName} />
          {abnLater ? (
            <>
              {claimThreeScreens() && <ClaimSteps current={3} />}
              <h1 className="text-[28px] leading-tight font-bold tracking-tight sm:text-[34px]">Confirm and save</h1>
              <p className="mt-3 mb-6 text-[15px] text-muted-foreground">
                It stays private. Next you&apos;ll add a few photos, and a person checks every listing before it goes live.
              </p>
            </>
          ) : (
            <>
              <p className="text-eyebrow text-primary-text">Last step</p>
              <h1 className="mt-2 text-[28px] leading-tight font-bold tracking-tight sm:text-[34px]">Our agreement and your ABN</h1>
              <p className="mt-3 mb-6 text-[15px] text-muted-foreground">
                Your ABN is optional: add it now or later from Edit listing. A person reviews every listing before anything goes live.
              </p>
            </>
          )}
          <SaveListingForm assisted={pending.row.origin === "assisted"} deferAbn={abnLater} agreementOnFile={await vendorAgreementOnFile(supabase)} />
        </div>
        <div>
          <ListingPreview draft={pending.draft} compact />
        </div>
      </div>
    </div>
  );
}

// After confirming their email (often in a different browser from the one
// they built it in), the vendor sees their own listing is safe and can open
// it to check or change anything before saving. Nothing is saved for them.
function SavedListingFound({ name }: { name: string }) {
  return (
    <div role="status" className="mb-6 flex flex-col gap-3 rounded-2xl surface-raised p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-[15px] leading-relaxed">
        <span className="font-semibold">Your email is confirmed.</span> {name.trim() ? `${name.trim()} is` : "Your listing is"} saved to your
        account. It&apos;s still private.
      </p>
      <Button variant="raised" className="shrink-0" nativeButton={false} render={<Link href="/become-a-vendor/start?review=1">Open your saved listing</Link>} />
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-lg px-4 py-16 text-center">{children}</div>;
}
