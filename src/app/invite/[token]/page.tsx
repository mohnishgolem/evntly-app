import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, Users } from "lucide-react";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { categoryLabel } from "@/lib/config";
import { formatEventDate } from "@/lib/email";
import { invitePath, inviteProblem, isInviteToken } from "@/lib/booking-invites";
import { AcceptInviteButton } from "@/components/accept-invite-button";

export const metadata: Metadata = {
  title: "Join a booking",
  robots: { index: false, follow: false },
  // The token is in the URL: don't hand it to other sites in Referer.
  referrer: "no-referrer",
};

// Someone opened an invite link (co-planners). Signed out, they're asked to
// log in or sign up first and come back here; the booking itself is only
// described to signed-in people, and only while the link is still usable.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const session = await getCurrentUser();
  const back = encodeURIComponent(invitePath(token));

  if (!session) {
    return (
      <InviteFrame title="You've been invited to help plan an event">
        <p className="text-muted-foreground">
          Someone wants you in on their booking on Evntly, so you can see the details and message the vendor together.
          Log in or create a free account to see the invite.
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Link
            href={`/signup?next=${back}`}
            className="inline-flex h-11 items-center justify-center rounded-full bg-primary px-5 font-semibold text-primary-foreground"
          >
            Create account
          </Link>
          <Link href={`/login?next=${back}`} className="btn-raised inline-flex h-11 items-center justify-center rounded-full px-5 font-semibold">
            Log in
          </Link>
        </div>
      </InviteFrame>
    );
  }

  const supabase = await createClient();
  const { data: preview } = isInviteToken(token)
    ? await supabase.rpc("preview_booking_invite", { p_token: token }).maybeSingle()
    : { data: null };
  const status = preview?.status ?? "invalid";

  if (status === "member" && preview?.booking_id) {
    return (
      <InviteFrame title="You're already in this booking">
        <Link
          href={`/bookings/${encodeURIComponent(preview.booking_id)}`}
          className="btn-raised mt-2 inline-flex h-11 items-center justify-center rounded-full px-5 font-semibold"
        >
          Open the booking
        </Link>
      </InviteFrame>
    );
  }

  const problem = inviteProblem(status);
  if (problem || !preview) {
    const p = problem ?? inviteProblem("invalid")!;
    return (
      <InviteFrame title={p.title}>
        <p className="text-muted-foreground">{p.body}</p>
        <Link href="/explore" className="btn-raised mt-6 inline-flex h-11 items-center justify-center rounded-full px-5 font-semibold">
          Explore vendors
        </Link>
      </InviteFrame>
    );
  }

  return (
    <InviteFrame title={`${preview.invited_by_name ?? "Someone"} invited you to plan their event`}>
      <div className="surface-raised rounded-card p-5">
        <p className="text-eyebrow text-primary-text">{categoryLabel(preview.service_type ?? "")}</p>
        <p className="mt-1 text-lg font-semibold">{preview.provider_name}</p>
        <p className="mt-1 inline-flex items-center gap-1 text-sm text-muted-foreground">
          <CalendarDays className="size-4" aria-hidden /> {formatEventDate(preview.event_date)}
        </p>
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        You&apos;ll see the booking and its messages, and can write to the vendor. Paying, changing and cancelling stay
        with the person who booked. You can leave any time.
      </p>
      <div className="mt-6">
        <AcceptInviteButton token={token} />
      </div>
    </InviteFrame>
  );
}

function InviteFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto max-w-md px-4 py-12">
        <span className="mb-4 flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary-text">
          <Users className="size-6" aria-hidden />
        </span>
        <h1 className="mb-3 text-title">{title}</h1>
        {children}
      </div>
    </div>
  );
}
