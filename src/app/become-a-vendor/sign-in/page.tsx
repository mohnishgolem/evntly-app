import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Lock } from "lucide-react";
import { ClaimCodeStep, EmailCodeSignIn } from "@/components/auth/email-code-sign-in";
import { FunnelPing } from "@/components/founding/funnel-ping";
import { createClient } from "@/lib/supabase/server";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { CONTINUE_PATH } from "@/lib/vendor-journey/handoff";
import { claimFirst, claimThreeScreens, passwordlessVendorSignIn } from "@/lib/vendor-journey/paths";
import { claimEmail } from "@/lib/vendor-journey/claim-first";
import { ClaimSteps } from "@/components/vendor-journey/claim-steps";
import { draftFromCookie } from "@/lib/vendor-journey/server";

export const metadata: Metadata = { title: "Sign in to save your listing", robots: { index: false, follow: false } };

// Step 2 of saving a listing: sign in (or create the account) with an
// emailed code or Google. The draft waits on this browser, and comes along
// if the email's link is opened on another device.
export default async function JourneySignInPage({ searchParams }: { searchParams: Promise<{ claim?: string }> }) {
  if (!passwordlessVendorSignIn()) redirect("/signup?role=vendor");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect(CONTINUE_PATH);

  const [stored, h, sp] = await Promise.all([draftFromCookie(), headers(), searchParams]);
  const name = stored?.draft.businessName.trim();
  // Claim-first: the code is already on its way (sent from the claim page).
  const sentTo = sp.claim === "1" && claimFirst() ? await claimEmail() : null;
  if (sentTo && stored) {
    const given = stored.row.email_source === "owner_provided" && (stored.row.email ?? "").toLowerCase() === sentTo.toLowerCase();
    return (
      <div className="min-h-full bg-canvas">
        <div className="mx-auto max-w-md px-4 py-8 sm:py-14">
          <p className="text-eyebrow text-primary-text">Claim your profile</p>
          <h1 className="mt-2 text-[28px] leading-tight font-bold tracking-tight">{name ? <>Confirm it&apos;s you to save {name}</> : "Confirm it's you"}</h1>
          <p className="mt-2 mb-6 flex items-start gap-2 text-[15px] text-muted-foreground">
            <Lock className="mt-1 size-4 shrink-0" aria-hidden />
            One code, then your profile is saved privately. Nothing goes live until you submit it and we&apos;ve checked it.
          </p>
          <ClaimCodeStep next={CONTINUE_PATH} given={given} />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto max-w-md px-4 py-8 sm:py-14">
        <FunnelPing event="signup_view" />
        {stored && claimThreeScreens() && <ClaimSteps current={2} />}
        <p className="text-eyebrow text-primary-text">{stored ? "Save your listing" : "Vendor sign in"}</p>
        <h1 className="mt-2 text-[28px] leading-tight font-bold tracking-tight">
          {name ? <>Sign in to save {name}</> : "Sign in or create your free account"}
        </h1>
        <p className="mt-2 mb-6 flex items-start gap-2 text-[15px] text-muted-foreground">
          <Lock className="mt-1 size-4 shrink-0" aria-hidden />
          {stored
            ? "Your listing stays private. New here or already have an account, it's the same step."
            : "New here or already have an account, it's the same step."}
        </p>
        <EmailCodeSignIn next={CONTINUE_PATH} inAppBrowser={isInAppBrowser(h.get("user-agent"))} />
      </div>
    </div>
  );
}
