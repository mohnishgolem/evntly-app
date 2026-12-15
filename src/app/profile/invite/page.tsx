import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, Gift, Store } from "lucide-react";
import { getCurrentUser } from "@/lib/data/user";
import { getReferralSettings } from "@/lib/data/referrals";
import { getPaymentsStatus } from "@/lib/payments/server";
import { createClient } from "@/lib/supabase/server";
import { SITE_URL } from "@/lib/config";
import { formatAud } from "@/lib/payments/money";
import { friendShareText, referralLink, vendorShareText } from "@/lib/referrals";
import { IconTile } from "@/components/ui/icon-tile";
import { ShareLink } from "@/components/referrals/share-link";

export const metadata: Metadata = {
  title: "Invite friends",
  robots: { index: false, follow: false },
};

// Refer a friend and refer a vendor: one link each, shared from the phone's
// share sheet. Rewards are Evntly credit, given when the person you invited
// has a booking completed through Evntly.
export default async function InvitePage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login?next=/profile/invite");
  const settings = await getReferralSettings();

  if (!settings.enabled) {
    return (
      <div className="mx-auto max-w-xl px-4 pt-8 pb-8 sm:px-6">
        <BackLink />
        <h1 className="mb-3 text-[28px] font-bold tracking-tight">Invite friends</h1>
        <p className="text-[15px] text-muted-foreground">Invites aren&apos;t open yet. Check back soon.</p>
      </div>
    );
  }

  const supabase = await createClient();
  const [{ data: code }, { data: summaryRows }, payments] = await Promise.all([
    supabase.rpc("my_customer_referral_code"),
    supabase.rpc("my_referral_summary"),
    getPaymentsStatus(),
  ]);
  const summary = summaryRows?.[0];
  const pct = `${(payments.commissionBps / 100).toLocaleString("en-AU", { maximumFractionDigits: 1 })}%`;
  const friendLink = code ? referralLink(SITE_URL, code, "friend") : null;
  const vendorLink = code ? referralLink(SITE_URL, code, "vendor") : null;

  return (
    <div className="mx-auto max-w-xl px-4 pt-8 pb-8 sm:px-6">
      <BackLink />
      <h1 className="mb-2 text-[28px] font-bold tracking-tight">Invite friends</h1>
      <p className="mb-6 text-[15px] text-muted-foreground">
        Share Evntly with people planning an event, or with a vendor you&apos;d recommend. You get {formatAud(settings.rewardCents)} Evntly
        credit when their first booking through Evntly is completed.
      </p>

      {(summary?.credit_cents ?? 0) > 0 && (
        <div className="mb-6 rounded-2xl surface-raised px-4 py-4">
          <p className="text-sm text-muted-foreground">Your Evntly credit</p>
          <p className="text-2xl font-semibold tabular-nums">{formatAud(summary!.credit_cents)}</p>
          <p className="mt-1 text-sm text-muted-foreground">Used automatically when you pay for a booking.</p>
        </div>
      )}

      {!friendLink || !vendorLink ? (
        <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive-text">
          We couldn&apos;t make your link. Refresh the page to try again.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <section aria-labelledby="refer-friend" className="rounded-2xl surface-raised p-5">
            <div className="mb-3 flex items-center gap-3">
              <IconTile icon={Gift} />
              <h2 id="refer-friend" className="text-lg font-semibold">
                Refer a friend
              </h2>
            </div>
            <p className="mb-4 text-[15px] text-muted-foreground">
              They get up to {formatAud(settings.friendCents)} off their first booking of {formatAud(settings.minTotalCents)} or more. You get{" "}
              {formatAud(settings.rewardCents)} credit once it&apos;s completed.
            </p>
            <ShareLink id="friend-link" link={friendLink} text={friendShareText(settings, friendLink)} label="Share your link" />
          </section>

          <section aria-labelledby="refer-vendor" className="rounded-2xl surface-raised p-5">
            <div className="mb-3 flex items-center gap-3">
              <IconTile icon={Store} />
              <h2 id="refer-vendor" className="text-lg font-semibold">
                Refer a vendor
              </h2>
            </div>
            <p className="mb-4 text-[15px] text-muted-foreground">
              Know a Sydney photographer, DJ, stylist or caterer? When they join and complete their first booking through Evntly, you get{" "}
              {formatAud(settings.rewardCents)} credit.
            </p>
            <ShareLink id="vendor-link" link={vendorLink} text={vendorShareText(vendorLink)} label="Share vendor link" />
          </section>
        </div>
      )}

      {summary && summary.joined > 0 && (
        <p className="mt-6 text-sm text-muted-foreground">
          {summary.joined} {summary.joined === 1 ? "person has" : "people have"} joined through your links
          {summary.rewarded > 0 ? `, ${summary.rewarded} with a completed booking` : ""}.
        </p>
      )}

      <p className="mt-6 text-xs text-muted-foreground">
        For new Evntly accounts only. One welcome discount per person. Discounts and credit apply automatically
        at payment, up to {pct} of each payment, one discount per payment. You can&apos;t refer yourself. Evntly may withhold rewards for misuse.
      </p>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/profile" className="mb-4 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeft className="size-4" aria-hidden />
      Profile
    </Link>
  );
}
