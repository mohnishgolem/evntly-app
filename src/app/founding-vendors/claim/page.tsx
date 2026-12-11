import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, MailWarning } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SourceCookie } from "@/components/founding/source-cookie";
import { ClaimButton } from "@/components/founding/claim-controls";
import { ApplicationStatusView } from "@/components/founding/application-status";
import { getCurrentUser } from "@/lib/data/user";
import { getFoundingPlaces, getMyFoundingStatus } from "@/lib/data/founding";
import { createClient } from "@/lib/supabase/server";
import { getPaymentsStatus } from "@/lib/payments/server";
import { claimPaymentsNote } from "@/lib/founding/payments-copy";
import { hashInviteToken, looksLikeInviteToken } from "@/lib/founding/tokens";
import { campaignFromParams, CLAIM_PATH, FOUNDING_PATH, referralFromParams, sourceFromParams, wantsAutoClaim, withAutoClaim, type FoundingSource } from "@/lib/founding/sources";
import { builderPath, singleVendorEntry, tagsFromNext } from "@/lib/vendor-journey/paths";

export const metadata: Metadata = {
  title: "Claim your founding vendor place",
  robots: { index: false, follow: false },
};

type InviteState = "valid" | "expired" | "claimed" | "invalid" | "preview";


export default async function ClaimPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawInvite = typeof params.invite === "string" ? params.invite : null;
  const invite = looksLikeInviteToken(rawInvite) ? rawInvite : null;
  const source: FoundingSource | null = sourceFromParams(params) ?? (invite ? "waitlist_email" : null);
  const referral = referralFromParams(params);
  const campaign = campaignFromParams(params);

  const supabase = await createClient();
  let inviteState: InviteState | null = rawInvite === "preview" ? "preview" : rawInvite ? "invalid" : null;
  let invitee: { maskedEmail: string | null; firstName: string | null } | null = null;
  if (invite) {
    const { data } = await supabase.rpc("beta_invite_lookup", { p_token_hash: hashInviteToken(invite) });
    const row = data?.[0];
    inviteState = (row?.state as InviteState | undefined) ?? "invalid";
    invitee = row ? { maskedEmail: row.masked_email, firstName: row.first_name } : null;
  }

  // Where to come back to after signing up / logging in.
  const back = new URLSearchParams();
  if (invite) back.set("invite", invite);
  if (source) back.set("src", source);
  if (referral) back.set("ref", referral);
  if (campaign) back.set("utm_content", campaign);
  const returnPath = back.size ? `${CLAIM_PATH}?${back}` : CLAIM_PATH;

  const [session, places, payments] = await Promise.all([getCurrentUser(), getFoundingPlaces(), getPaymentsStatus()]);
  const full = places ? places.remaining <= 0 : false;

  return (
    <div className="min-h-full bg-canvas">
    <div className="mx-auto max-w-xl px-4 py-10 sm:py-14">
      <SourceCookie source={source} referral={referral} campaign={campaign} />
      {!session ? (
        <SignedOut inviteState={inviteState} invitee={invitee} returnPath={returnPath} full={full} paymentsEnabled={payments.enabled} />
      ) : (
        <SignedIn invite={invite} inviteState={inviteState} invitee={invitee} source={source} referral={referral} full={full} email={session.user.email ?? null} autoClaim={wantsAutoClaim(params)} paymentsEnabled={payments.enabled} />
      )}
    </div>
    </div>
  );
}

function InviteNotice({ state, invitee, signedIn }: { state: InviteState | null; invitee: { maskedEmail: string | null; firstName: string | null } | null; signedIn: boolean }) {
  if (!state) return null;
  if (state === "valid") {
    return (
      <p className="surface-pressed mb-6 rounded-2xl p-4 text-[15px]">
        {invitee?.firstName ? `Hi ${invitee.firstName}, your` : "Your"} invitation is ready
        {invitee?.maskedEmail ? (
          <>
            {" "}
            — it was sent to <span className="font-medium">{invitee.maskedEmail}</span>.{" "}
            {signedIn ? "" : "Sign up or log in with that email so we can link it to your account."}
          </>
        ) : (
          "."
        )}
      </p>
    );
  }
  const text: Record<Exclude<InviteState, "valid">, string> = {
    expired: "This invitation link has expired. You can still claim a place below, or email hello@evntlyapp.com for a new link.",
    claimed: "This invitation link has already been used. If that was you, log in to see your application.",
    invalid: "We couldn't find that invitation. It may have been replaced by a newer email. You can still claim a place below.",
    preview: "This is a preview link from a test email — it isn't linked to a real invitation.",
  };
  return (
    <p className="surface-raised mb-6 flex gap-2.5 rounded-card p-4 text-sm">
      <MailWarning className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden />
      {text[state]}
    </p>
  );
}

function SignedOut({
  inviteState,
  invitee,
  returnPath,
  full,
  paymentsEnabled,
}: {
  inviteState: InviteState | null;
  invitee: { maskedEmail: string | null; firstName: string | null } | null;
  returnPath: string;
  full: boolean;
  paymentsEnabled: boolean;
}) {
  const next = encodeURIComponent(withAutoClaim(returnPath));
  return (
    <>
      <h1 className="mb-2 text-title">Claim your free vendor account</h1>
      <p className="mb-6 text-muted-foreground">
        Create your account, set up your business listing and submit it for review. It takes about 10 minutes.
      </p>
      <InviteNotice state={inviteState} invitee={invitee} signedIn={false} />
      {full && <FullNotice />}
      <div className="grid gap-2">
        {singleVendorEntry() && !inviteState ? (
          // One way in: build the listing first, sign in when saving it.
          <Button size="lg" nativeButton={false} render={<Link href={builderPath(tagsFromNext(returnPath))}>Start my free listing</Link>} />
        ) : (
          <Button size="lg" nativeButton={false} render={<Link href={`/signup?role=vendor&next=${next}`}>Create my free vendor account</Link>} />
        )}
        <Button size="lg" variant="outline" nativeButton={false} render={<Link href={`/login?next=${next}`}>I already have an Evntly account</Link>} />
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        Already have an account? Log in — you won&apos;t need to register again, and we&apos;ll use your existing listing.
      </p>
      <WhatYouNeed paymentsEnabled={paymentsEnabled} />
    </>
  );
}

function FullNotice() {
  return (
    <p className="surface-raised mb-6 rounded-card p-4 text-sm">
      All founding places are filled right now. You can still apply. We&apos;ll review your listing as usual and let you know
      if a place opens up.{" "}
      <Link href={`${FOUNDING_PATH}#waitlist`} className="font-medium underline underline-offset-2">
        Or join the waitlist
      </Link>
    </p>
  );
}

function WhatYouNeed({ paymentsEnabled }: { paymentsEnabled: boolean }) {
  // Matches the listing form: phone is optional, photos come after submitting.
  const items = [
    "Your business name and category",
    "Your ABN if you have one (optional, you can add it later)",
    "A short description, your starting rate and the Sydney areas you service",
    "A photo of your work (3 or more recommended; DJs, MCs, celebrants and event planners: a photo and a short description of how you run the day). You add these after you submit, before we approve your listing",
  ];
  return (
    <div className="surface-raised mt-8 rounded-card p-5">
      <p className="mb-3 font-medium">What you&apos;ll need</p>
      <ul className="space-y-2 text-sm">
        {items.map((i) => (
          <li key={i} className="flex gap-2.5">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-text" aria-hidden />
            {i}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-muted-foreground">
        Every listing is checked by our team before it goes live.{claimPaymentsNote(paymentsEnabled)}
      </p>
    </div>
  );
}

async function SignedIn({
  invite,
  inviteState,
  invitee,
  source,
  referral,
  full,
  email,
  autoClaim,
  paymentsEnabled,
}: {
  invite: string | null;
  inviteState: InviteState | null;
  invitee: { maskedEmail: string | null; firstName: string | null } | null;
  source: FoundingSource | null;
  referral: string | null;
  full: boolean;
  email: string | null;
  autoClaim: boolean;
  paymentsEnabled: boolean;
}) {
  const status = await getMyFoundingStatus();
  const application = status?.application ?? null;
  const listing = status?.listing ?? null;

  if (!application) {
    return (
      <>
        <h1 className="mb-2 text-title">Claim your founding vendor place</h1>
        <p className="mb-6 text-muted-foreground">
          {listing
            ? `We'll use your existing listing, ${listing.name}, for your application. No need to sign up again.`
            : "Next you'll set up your business listing, then submit it for review."}
        </p>
        <InviteNotice state={inviteState} invitee={invitee} signedIn />
        {full && <FullNotice />}
        <ClaimButton
          invite={invite}
          source={source}
          referral={referral}
          label={listing ? "Apply with my listing" : "Claim my place"}
          // Back from sign-up or log-in after tapping Claim: no second tap.
          // Only for a fresh account (no listing to confirm) and when there's
          // no invitation problem the vendor should read first.
          autoSubmit={autoClaim && !listing && (inviteState === null || inviteState === "valid")}
        />
        {email && <p className="mt-3 text-xs text-muted-foreground">Signed in as {email}.</p>}
        {!listing && <WhatYouNeed paymentsEnabled={paymentsEnabled} />}
      </>
    );
  }

  return <ApplicationStatusView application={application} listing={listing} checklist={status?.checklist ?? []} full={full} />;
}
