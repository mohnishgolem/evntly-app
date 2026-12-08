import { headers } from "next/headers";
import { isInAppBrowser } from "@/lib/in-app-browser";
import type { Metadata } from "next";
import { AuthTabs } from "@/components/auth/auth-tabs";
import { BookingReturnNote, ReviewReturnNote } from "@/components/auth/booking-return-note";
import { isReviewReturn } from "@/lib/profile-reviews";
import { isBookingReturn, safeNextPath, isPlanReturn } from "@/lib/safe-redirect";
import { isFoundingPath } from "@/lib/founding/sources";
import { FunnelPing } from "@/components/founding/funnel-ping";
import { FEE_SUMMARY, PHOTO_RULE } from "@/lib/vendor-terms";
import { redirect } from "next/navigation";
import { builderPath, isVendorJourneyPath, singleVendorEntry, tagsFromNext } from "@/lib/vendor-journey/paths";

export const metadata: Metadata = {
  title: "Sign up",
  description: "Create an Evntly account to plan an event or list your business.",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string; next?: string }>;
}) {
  const { role, next: rawNext } = await searchParams;
  const next = rawNext ? safeNextPath(rawNext) : undefined;
  const booking = isBookingReturn(next);
  const review = isReviewReturn(next);
  const founding = role === "vendor" && isFoundingPath(next);
  const plan = !founding && isPlanReturn(next);

  // One way in for vendors: the listing builder (no account needed to
  // start). Booking, review and plan returns, journey sign-ins with the
  // passwordless page switched off, and founding invites keep this form.
  if (
    role === "vendor" &&
    singleVendorEntry() &&
    !booking &&
    !review &&
    !plan &&
    !isVendorJourneyPath(next) &&
    !tagsFromNext(next)?.has("invite")
  ) {
    redirect(builderPath(tagsFromNext(next)));
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col justify-center px-4 py-16">
      <h1 className="mb-1 text-2xl font-bold">
        {booking
          ? "Create your account to book"
          : review
            ? "Create your account to post your review"
            : founding
              ? "Create your free listing"
              : plan
                ? "Save your plan"
                : "Join Evntly"}
      </h1>
      <p className="mb-6 text-sm text-muted-foreground">
        {booking || review
          ? "It takes a minute and it's free."
          : plan
            ? "Create a free account and your timeline, checklist and vendor ideas come with you."
          : founding
            ? "Step 1 of 2: create your free account. Next you'll set up your listing."
            : "Create your account to plan an event or list your business."}
      </p>
      {booking && <BookingReturnNote />}
      {review && <ReviewReturnNote />}
      {founding && <FunnelPing event="signup_view" />}
      <AuthTabs
        defaultTab="signup"
        defaultRole={role === "vendor" && !booking && !plan ? "vendor" : "customer"}
        next={next}
        inAppBrowser={isInAppBrowser((await headers()).get("user-agent"))}
      />
      {founding && (
        <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
          For your listing you&apos;ll need your business name, the Sydney areas you cover and a starting rate (your ABN is optional).{" "}
          {PHOTO_RULE} {FEE_SUMMARY}
        </p>
      )}
    </div>
  );
}
