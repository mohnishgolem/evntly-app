import type { Metadata } from "next";
import { headers } from "next/headers";
import { after } from "next/server";
import { recordClaimVisit } from "@/lib/vendor-journey/link-views";
import Link from "next/link";
import { Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ListingPreview } from "@/components/vendor-journey/listing-preview";
import { openClaimLink } from "@/lib/actions/vendor-journey";
import { confirmClaimLink } from "@/lib/actions/claim-flow";
import { ClaimSteps } from "@/components/vendor-journey/claim-steps";
import { claimFirst, claimFirstFor, claimSaveBeforeAbn, claimThreeScreens } from "@/lib/vendor-journey/paths";
import { createClient } from "@/lib/supabase/server";
import { ClaimForm, DeclinePanel, NewLinkRequest } from "@/components/vendor-journey/claim-form";
import { FunnelPing } from "@/components/founding/funnel-ping";
import { headers } from "next/headers";
import { draftByToken, inviteStateByToken } from "@/lib/vendor-journey/server";
import { isInAppBrowser } from "@/lib/in-app-browser";
import type { ListingDraft } from "@/lib/vendor-journey/draft";

export const metadata: Metadata = {
  title: "Your Evntly listing draft",
  robots: { index: false, follow: false },
  // The link is a secret: never send it on to other sites.
  referrer: "no-referrer",
};

// A business owner opens the private link our team sent them. Either they
// see the draft we prepared with their permission (assisted; only their own
// verified email can save it), or the listing they started themselves that
// got stuck on another browser (self). Either way they choose to review it;
// nothing is public, and saving still needs a verified account and
// the vendor agreement.
export default async function ClaimDraftPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Pilot measurement: a person's page load vs a chat app's link preview
  // (recorded after the response, never blocks the page).
  const userAgent = (await headers()).get("user-agent");
  after(() => recordClaimVisit(token, userAgent));
  const found = await draftByToken(token);

  if (found?.row.origin === "self") return <OwnDraft token={token} draft={found.draft} />;

  const invite = found ? null : await inviteStateByToken(token);
  // An expired draft-first invite keeps its one-tap delete (we messaged them
  // unasked, so the opt-out outlives the link), whatever the claim-first flag.
  if (invite?.state === "expired" && invite.preparedBasis === "draft_first_invite") {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="text-title">This invitation has expired</h1>
        <p className="mt-3 text-muted-foreground">
          The draft we prepared for {invite.businessName || "your business"} is no longer claimable. Want it after all? Ask for a new link and
          we&apos;ll send it in the chat where we messaged you. Not interested? Delete it and we won&apos;t contact you again.
        </p>
        <NewLinkRequest token={token} />
        <DeclinePanel token={token} draftFirst />
      </div>
    );
  }
  if (!found && claimFirst()) {
    // Say what actually happened to this invitation (never a way in).
    if (invite?.state === "claimed") {
      return (
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <h1 className="text-title">Your listing is already saved</h1>
          <p className="mt-3 text-muted-foreground">
            {invite.businessName || "This listing"} has been claimed. Sign in with the same email to carry on where you left off.
          </p>
          <Button className="mt-6" size="lg" nativeButton={false} render={<Link href="/become-a-vendor/sign-in">Sign in</Link>} />
        </div>
      );
    }
    if (invite?.state === "expired") {
      return (
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <h1 className="text-title">This invitation has expired</h1>
          <p className="mt-3 text-muted-foreground">
            Invitations last 14 days. Ask for a new one and we&apos;ll send it in the chat where we messaged you. Nothing you saved is lost.
          </p>
          <NewLinkRequest token={token} />
        </div>
      );
    }
    if (invite?.state === "cancelled") {
      return (
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <h1 className="text-title">This invitation was cancelled</h1>
          <p className="mt-3 text-muted-foreground">
            If that&apos;s a mistake, reply to the message we sent you or email hello@evntlyapp.com.
          </p>
        </div>
      );
    }
  }
  if (!found || found.row.origin !== "assisted") {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="text-title">This link has expired</h1>
        <p className="mt-3 text-muted-foreground">
          Claim links last 30 days and stop working once used or replaced. Email{" "}
          <a className="font-medium text-foreground underline underline-offset-2" href="mailto:hello@evntlyapp.com">
            hello@evntlyapp.com
          </a>{" "}
          and we&apos;ll send a new one, or build your listing yourself.
        </p>
        <Button className="mt-6" size="lg" nativeButton={false} render={<Link href="/become-a-vendor/start">Build my listing</Link>} />
      </div>
    );
  }

  const open = openClaimLink.bind(null, token);
  const confirm = confirmClaimLink.bind(null, token);
  const abnLater = claimSaveBeforeAbn();
  const threeScreens = claimThreeScreens();
  if (claimFirstFor(found.row)) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const inApp = isInAppBrowser((await headers()).get("user-agent"));
    return <ClaimFirstPage token={token} found={found} signedIn={!!user} inApp={inApp} />;
  }

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_380px] lg:py-14">
        <div>
          {threeScreens && <ClaimSteps current={1} />}
          <p className="text-eyebrow text-primary-text">Prepared for you by Evntly</p>
          <h1 className="mt-2 text-[30px] leading-tight font-bold tracking-tight sm:text-[38px]">
            We&apos;ve drafted your listing. Is it right?
          </h1>
          <p className="mt-4 text-[17px] leading-relaxed text-muted-foreground">
            {found.row.prepared_basis === "draft_first_invite"
              ? "We drafted this free listing from your public business pages so you can see how it would look. Check every detail, change anything you like, or delete it below."
              : "You told us we could get your listing started. Check every detail, change anything you like and add your own touch."}{" "}
            It only becomes your listing when you save it, and only goes live after you submit it and we&apos;ve checked it.
          </p>

          <ul className="mt-6 space-y-3 text-[15px]">
            <li className="flex gap-3">
              <Lock className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-semibold">Private.</span> Nobody else can see this draft. Don&apos;t forward this link.
              </span>
            </li>
            <li className="flex gap-3">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-semibold">You&apos;re in control.</span>{" "}
                {abnLater
                  ? "Saving it takes a minute: sign in with your email and accept the vendor agreement. Your photos come next, before anything goes live."
                  : "To save it you'll sign in with your email and accept the vendor agreement, the same as every Evntly vendor. Your ABN is optional."}
                {!found.row.email && (
                  <> Then we&apos;ll send a short code to your business&apos;s Instagram, Facebook or website email for you to type in, so we know it&apos;s really you.</>
                )}
              </span>
            </li>
          </ul>

          {threeScreens ? (
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <form action={confirm}>
                <Button type="submit" size="lg" className="w-full">
                  Looks right: save it as mine
                </Button>
              </form>
              <form action={open}>
                <Button type="submit" size="lg" variant="raised" className="w-full">
                  Change something first
                </Button>
              </form>
            </div>
          ) : (
            <form action={open} className="mt-8">
              <Button type="submit" size="lg">
                Review and edit my listing
              </Button>
            </form>
          )}
          {found.row.prepared_basis === "draft_first_invite" ? (
            <DeclinePanel token={token} draftFirst />
          ) : (
            <p className="mt-3 text-sm">
              <a className="text-muted-foreground underline underline-offset-2" href="mailto:hello@evntlyapp.com?subject=Please%20delete%20my%20Evntly%20draft">
                Not my business, or not for me: delete it
              </a>
            </p>
          )}
          <p className="mt-3 text-sm text-muted-foreground">Free to list. Questions? Reply to the message we sent you, or email hello@evntlyapp.com.</p>
        </div>

        <div>
          <ListingPreview draft={found.draft} />
        </div>
      </div>
    </div>
  );
}

// The vendor's own draft, re-linked by our team after it was left on another
// browser. Same review step; no "prepared for you" wording.
function OwnDraft({ token, draft }: { token: string; draft: ListingDraft }) {
  const open = openClaimLink.bind(null, token);
  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_380px] lg:py-14">
        <div>
          <p className="text-eyebrow text-primary-text">Your saved listing</p>
          <h1 className="mt-2 text-[30px] leading-tight font-bold tracking-tight sm:text-[38px]">Pick up where you left off</h1>
          <p className="mt-4 text-[17px] leading-relaxed text-muted-foreground">
            This is the listing you started on Evntly. Open it to check your answers and finish it. It only becomes your listing when
            you save it, and only goes live after you submit it and we&apos;ve checked it.
          </p>
          <ul className="mt-6 space-y-3 text-[15px]">
            <li className="flex gap-3">
              <Lock className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-semibold">Private.</span> Nobody else can see this draft. Don&apos;t forward this link.
              </span>
            </li>
            <li className="flex gap-3">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-semibold">You&apos;re in control.</span> To save it you&apos;ll log in with a confirmed email and accept the
                vendor agreement. Your ABN is optional.
              </span>
            </li>
          </ul>
          <form action={open} className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button type="submit" size="lg">
              Open your saved listing
            </Button>
          </form>
          <p className="mt-3 text-sm text-muted-foreground">Questions? Reply to the message we sent you, or email hello@evntlyapp.com.</p>
        </div>
        <div>
          <ListingPreview draft={draft} />
        </div>
      </div>
    </div>
  );
}

// Claim-first (Sai, 1 Dec 2026): review, then claim right here with one
// consent tick and an emailed code. Trust details up front.
function ClaimFirstPage({
  token,
  found,
  signedIn,
  inApp,
}: {
  token: string;
  found: NonNullable<Awaited<ReturnType<typeof draftByToken>>>;
  signedIn: boolean;
  inApp: boolean;
}) {
  const draftFirst = found.row.prepared_basis === "draft_first_invite";
  const open = openClaimLink.bind(null, token);
  const emailGiven = found.row.email_source === "owner_provided" && !!found.row.email;
  const prepared = new Date(found.row.created_at).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "long" });
  return (
    <div className="min-h-full bg-canvas">
      <FunnelPing event="claim_reviewed" />
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_380px] lg:py-14">
        <div className="min-w-0">
          <p className="text-eyebrow text-primary-text">Prepared for you by Evntly</p>
          <h1 className="mt-2 text-[30px] leading-tight font-bold tracking-tight sm:text-[38px]">Your Evntly profile is ready to claim</h1>
          <p className="mt-4 text-[17px] leading-relaxed text-muted-foreground">
            {draftFirst ? (
              <>
                On {prepared} we drafted this free listing from your public business pages, so you can see how it would look before deciding. Claim it,
                change it, or delete it below. It stays private unless you submit it and we&apos;ve checked it.
              </>
            ) : (
              <>
                You said yes in our chat, so on {prepared} we drafted this from your public business profile. Check it, then claim it: it takes about a
                minute. It stays private until you submit it and we&apos;ve checked it.
              </>
            )}
          </p>
          <ul className="mt-6 space-y-3 text-[15px]">
            <li className="flex gap-3">
              <Lock className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-semibold">Private.</span> Nobody else can see this draft. Don&apos;t forward this link.
              </span>
            </li>
            <li className="flex gap-3">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-semibold">Free to list.</span> See the{" "}
                <Link href="/founding-vendors" target="_blank" className="underline underline-offset-2">
                  Founding Vendor terms
                </Link>{" "}
                for how it works. We can&apos;t promise enquiries or bookings, and a real person checks every listing.
                {!emailGiven && found.row.email_source !== "published" && (
                  <> After you claim it, we&apos;ll send a short code to your business&apos;s Instagram or Facebook to confirm it&apos;s really yours.</>
                )}
              </span>
            </li>
          </ul>
          {inApp && !signedIn && (
            <p className="mt-6 rounded-xl bg-secondary p-3 text-sm">
              You can claim it right here in this app: we&apos;ll email you a 6-digit code, so you won&apos;t need a password or Google. If a page
              doesn&apos;t load, tap ••• and choose &quot;Open in browser&quot;.
            </p>
          )}
          <ClaimForm token={token} emailGiven={emailGiven} signedIn={signedIn} />
          <form action={open} className="mt-3">
            <Button type="submit" size="lg" variant="raised" className="w-full">
              Change something first
            </Button>
          </form>
          <DeclinePanel token={token} draftFirst={draftFirst} />
          <p className="mt-4 text-sm text-muted-foreground">
            Not ready yet? Close this page: your link keeps working until{" "}
            {new Date(found.row.expires_at).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "long" })}, and anything you save
            stays saved.
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            Questions? Reply to the message we sent you, or email hello@evntlyapp.com. How we handle your details:{" "}
            <Link href="/privacy-policy" target="_blank" className="underline underline-offset-2">
              Privacy Policy
            </Link>
            .
          </p>
        </div>
        <div>
          <ListingPreview draft={found.draft} />
        </div>
      </div>
    </div>
  );
}
