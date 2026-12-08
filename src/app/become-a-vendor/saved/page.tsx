import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, Circle, Clock, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { finishLater } from "@/lib/actions/claim-flow";
import { claimOwnershipForProvider } from "@/lib/vendor-journey/server";
import { FINISH_PATH } from "@/lib/listing-completion";

export const metadata: Metadata = { title: "Your business profile is saved", robots: { index: false, follow: false } };

// Claim-first success screen: the profile is saved (privately) the moment
// the code is right. It says exactly what's true: saved, whether ownership
// is verified yet, and that nothing is live until it's submitted and checked.
export default async function ClaimSavedPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/become-a-vendor/sign-in");
  const { data: listing } = await supabase.rpc("my_service_providers").select("id, name, status, abn").limit(1).maybeSingle();
  if (!listing) redirect("/become-a-vendor/save");
  if (listing.status !== "draft") redirect("/vendor-dashboard");
  const claim = await claimOwnershipForProvider(listing.id as string);
  const verified = !claim || !!claim.ownership_verified_at;
  const waitingForCode = !!claim && !verified && claim.ownership_method === "channel_code";

  const steps: { label: string; state: "done" | "wait" | "todo" }[] = [
    { label: "Profile saved privately", state: "done" },
    { label: "Account confirmed", state: "done" },
    {
      label: verified
        ? "Business ownership confirmed"
        : waitingForCode
          ? "Business ownership: we'll message a short code to your business's Instagram or Facebook. Nothing to do yet."
          : "Business ownership: we're checking your email belongs to the business",
      state: verified ? "done" : "wait",
    },
    { label: listing.abn ? "ABN added" : "Add your ABN (optional, any time)", state: listing.abn ? "done" : "todo" },
    { label: "Add a photo of your work", state: "todo" },
    { label: "Check your description and quote details", state: "todo" },
    { label: "Submit for review: we check every listing before it goes live", state: "todo" },
  ];

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto max-w-lg px-4 py-10 sm:py-16">
        <div role="status" className="flex flex-col items-start gap-3">
          <span className="flex size-12 items-center justify-center rounded-full bg-success/15 text-success-text">
            <PartyPopper className="size-6" aria-hidden />
          </span>
          <h1 className="text-[30px] leading-tight font-bold tracking-tight">Your business profile is saved!</h1>
          <p className="text-[17px] leading-relaxed text-muted-foreground">
            You&apos;re almost ready to go live on Evntly. Complete the remaining details below whenever you&apos;re ready.
          </p>
          <p className="rounded-full bg-secondary px-3 py-1 text-sm font-medium">
            {String(listing.name ?? "Your listing")}: saved, not live yet
          </p>
        </div>

        <ol className="mt-8 space-y-3" aria-label="Your progress">
          {steps.map((s) => (
            <li key={s.label} className="flex gap-3 text-[15px]">
              {s.state === "done" ? (
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success-text" aria-label="Done" />
              ) : s.state === "wait" ? (
                <Clock className="mt-0.5 size-5 shrink-0 text-warning-text" aria-label="With us" />
              ) : (
                <Circle className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label="To do" />
              )}
              <span className={s.state === "done" ? "text-muted-foreground" : ""}>{s.label}</span>
            </li>
          ))}
        </ol>

        <div className="mt-8 flex flex-col gap-3">
          <Button size="lg" className="w-full" nativeButton={false} render={<Link href={FINISH_PATH}>Finish my profile</Link>} />
          <form action={finishLater}>
            <Button type="submit" size="lg" variant="raised" className="w-full">
              I&apos;ll finish later
            </Button>
          </form>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">
          Everything you&apos;ve done is saved. Come back any time: sign in at evntlyapp.com with the same email and we&apos;ll bring you
          straight here.
        </p>
      </div>
    </div>
  );
}
