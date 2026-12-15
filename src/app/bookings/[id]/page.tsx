import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CalendarDays, ChevronLeft, MapPin, MessageCircle, Receipt } from "lucide-react";
import { getAdminSession, getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { BOOKING_COLUMNS } from "@/lib/public-columns";
import { BookingPeople } from "@/components/booking-people";
import { categoryLabel } from "@/lib/config";
import { formatEventDate } from "@/lib/email";
import { getPaymentsStatus } from "@/lib/payments/server";
import { BookingPayments, type PaymentMilestone } from "@/components/payments/booking-payments";
import { DirectPaymentNotice } from "@/components/payments/direct-payment-notice";
import { VendorBookingActions } from "@/components/vendor-booking-actions";
import { DisputePanel } from "@/components/dispute-panel";
import { JobCardPanel } from "@/components/job-card-panel";
import { getJobCardForBooking } from "@/lib/data/job-cards";
import { loadBookingDisputes } from "@/lib/data/disputes";
import { sydneyDate } from "@/lib/event-dates";
import { conversationIdFor } from "@/lib/messages";
import { BookingProgress } from "@/components/booking-progress";
import { HelpTip } from "@/components/help/help-tip";

export const metadata: Metadata = {
  title: "Booking",
  robots: { index: false, follow: false },
};

// One page for both parties to a booking: details, the payment plan and its
// milestones, and the payment history. Bookings and payment tables are RLS
// scoped to the two parties, so anyone else gets a 404 — except people the
// customer invited (Connections), who can read the booking and get the
// read-only MemberBookingView below, with no payment or dispute controls.
export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paid?: string; joined?: string }>;
}) {
  const { id } = await params;
  const { paid, joined } = await searchParams;
  const session = await getCurrentUser();
  if (!session) redirect(`/login?next=/bookings/${encodeURIComponent(id)}`);

  const supabase = await createClient();
  const { data: booking } = await supabase.from("bookings").select(BOOKING_COLUMNS).eq("id", id).maybeSingle();
  if (!booking) {
    // Someone the customer invited (Connections) can't read the booking row
    // (price, notes, payment ids). member_booking() gives them the details
    // only: no payment, dispute or job controls.
    const { data: memberRows } = await supabase.rpc("member_booking", { p_booking_id: id });
    const memberBooking = memberRows?.[0];
    if (memberBooking) return <MemberBookingView booking={memberBooking} joined={joined === "1"} />;
    notFound();
  }
  const partyRole =
    booking.provider_owner_user_id === session.user.id ? "vendor" : booking.client_user_id === session.user.id ? "customer" : null;
  // Admins (with their second factor) get a read-only view for support.
  const adminView = !partyRole && (await getAdminSession()).mfa === "ok";
  if (!partyRole && !adminView) notFound();
  const role = partyRole ?? "admin";

  const { data: plan } = await supabase
    .from("payment_plans")
    .select("id, plan_type, status, total_cents, commission_bps, change_note, vendor_user_id")
    .eq("booking_id", booking.id)
    .maybeSingle();

  const [{ data: milestoneRows }, { data: eventRows }, status] = await Promise.all([
    plan
      ? supabase.from("payment_milestones").select("*").eq("plan_id", plan.id).order("position")
      : Promise.resolve({ data: [] as never[] }),
    plan
      ? supabase
          .from("payment_events")
          .select("id, event, actor_role, created_at, milestone_id")
          .eq("plan_id", plan.id)
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [] as never[] }),
    getPaymentsStatus(),
  ]);

  // Evidence links: short-lived signed URLs (the bucket is private and
  // storage RLS only lets the two parties read this plan's folder).
  const allPaths = (milestoneRows ?? []).flatMap((m) => m.evidence_paths);
  const { data: signed } = allPaths.length
    ? await supabase.storage.from("milestone-evidence").createSignedUrls(allPaths, 60 * 30)
    : { data: [] };
  const urlFor = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));

  const milestones: PaymentMilestone[] = (milestoneRows ?? []).map((m) => ({
    id: m.id,
    position: m.position,
    kind: m.kind,
    name: m.name,
    deliverables: m.deliverables,
    amount_cents: m.amount_cents,
    due_date: m.due_date,
    work_status: m.work_status,
    funding_status: m.funding_status,
    payout_status: m.payout_status,
    paid_out_at: m.paid_out_at,
    refunded_cents: m.refunded_cents,
    discount_cents: m.discount_cents,
    discount_kind: m.discount_kind,
    payment_in_flight: !!m.checkout_session_id && ["unfunded", "processing"].includes(m.funding_status),
    vendor_note: m.vendor_note,
    customer_note: m.customer_note,
    evidence: m.evidence_paths.map((p) => ({ path: p, url: urlFor.get(p) ?? null, name: p.split("/").pop()!.replace(/^[0-9a-f-]{36}-/, "") })),
  }));
  const nameById = new Map(milestones.map((m) => [m.id, m.name]));

  // Whether the vendor can receive payouts (customers can't read the
  // vendor's account row, so this one boolean comes from the server).
  let vendorReady = false;
  const admin = createAdminClient();
  if (admin) {
    const { data: acct } = await admin
      .from("stripe_accounts")
      .select("transfers_active")
      .eq("user_id", booking.provider_owner_user_id!)
      .maybeSingle();
    vendorReady = !!acct?.transfers_active;
  }

  const totalCents = Math.round(Number(booking.total_price ?? 0) * 100);
  // The job card holds the completion steps (vendor marks the job done,
  // customer confirms). Emails about those steps link here, so it has to be
  // on this page, not only in the booking lists.
  const showJobCard = role !== "admin" && (booking.status === "confirmed" || booking.status === "completed");
  const [disputes, { jobCard, checklist }] = await Promise.all([
    loadBookingDisputes(booking.id, session.user.id),
    showJobCard ? getJobCardForBooking(booking.id) : Promise.resolve({ jobCard: null, checklist: [] }),
  ]);
  // Connections: who else is planning this booking (customer and vendor).
  const [{ data: peopleRows }, { data: inviteRows }] =
    role === "admin"
      ? [{ data: [] }, { data: [] }]
      : await Promise.all([
          supabase.rpc("booking_people", { p_booking_id: booking.id }),
          role === "customer"
            ? supabase
                .from("booking_invites")
                .select("id, email, expires_at")
                .eq("booking_id", booking.id)
                .is("accepted_at", null)
                .is("revoked_at", null)
                .gt("expires_at", new Date().toISOString())
                .order("created_at")
            : Promise.resolve({ data: [] }),
        ]);
  // Same window the open_booking_dispute RPC enforces.
  const canDispute = booking.status !== "declined" && booking.event_date >= sydneyDate(-90);
  const backHref = role === "vendor" ? "/vendor-dashboard/bookings" : role === "admin" ? "/admin/payments" : "/dashboard/bookings";

  return (
    <div className="min-h-full bg-canvas">
    <div className="mx-auto max-w-2xl px-4 py-8">
      <Link href={backHref} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" aria-hidden /> {role === "admin" ? "Payments" : "Bookings"}
      </Link>

      {paid && (
        <p role="status" className="mb-4 rounded-2xl border border-success/30 bg-success/10 px-4 py-3 text-sm">
          Thanks — your payment is being confirmed. It&apos;ll show as paid here within a minute.
        </p>
      )}

      <header className="surface-raised mb-6 rounded-card p-5 sm:p-6">
        <p className="text-eyebrow text-primary-text">{categoryLabel(booking.service_type)}</p>
        <h1 className="mt-1 text-title">
          {role === "vendor" ? booking.client_label ?? booking.client_name ?? "Customer" : booking.provider_name}
        </h1>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-4" aria-hidden /> {formatEventDate(booking.event_date)}
            {booking.event_time ? ` · ${booking.event_time}` : ""}
          </span>
          {booking.event_address && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-4" aria-hidden /> {booking.event_address}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="capitalize">Status: {booking.status}</span>
            <HelpTip label="What booking statuses mean" article="booking-statuses">
              Pending: waiting for the vendor to confirm. Confirmed: the date is locked in. Completed: the vendor marked
              the job done and the customer confirmed it. Cancelled: called off by either side.
            </HelpTip>
          </span>
        </div>
        <BookingProgress status={booking.status} className="mt-5" />
        {(booking.status === "cancelled" || booking.status === "declined") && (
          <p className="surface-pressed mt-4 rounded-2xl px-4 py-3 text-sm text-foreground/75">
            This booking was {booking.status}. Cancellation and refund terms are in the quote and Evntly&apos;s{" "}
            <Link href="/cancellation-refund-dispute-policy" className="font-medium text-foreground underline underline-offset-2">
              Cancellation, Refund &amp; Dispute Policy
            </Link>
            .
          </p>
        )}
        {role !== "admin" && (
          <div className="mt-4 flex flex-wrap gap-2 text-sm">
            <Link
              href={`/messages/${encodeURIComponent(conversationIdFor(booking.provider_id, booking.client_user_id ?? session.user.id))}`}
              className="btn-raised inline-flex h-10 items-center gap-1.5 rounded-full px-4 font-semibold"
            >
              <MessageCircle className="size-4" aria-hidden /> Messages
            </Link>
            {(booking.status === "confirmed" || booking.status === "completed") && (
              <Link
                href={`/bookings/${booking.id}/invoice`}
                className="btn-raised inline-flex h-10 items-center gap-1.5 rounded-full px-4 font-semibold"
              >
                <Receipt className="size-4" aria-hidden /> Invoice
              </Link>
            )}
          </div>
        )}
        {role === "vendor" && <VendorBookingActions bookingId={booking.id} status={booking.status} />}
      </header>

      {(role === "customer" || role === "vendor") && (
        <BookingPeople
          role={role}
          bookingId={booking.id}
          vendorName={booking.provider_name ?? "your vendor"}
          people={peopleRows ?? []}
          invites={inviteRows ?? []}
          canInvite={booking.status !== "cancelled" && booking.status !== "declined"}
        />
      )}

      {jobCard && (
        <section aria-labelledby="job-heading" className="mb-8">
          <h2 id="job-heading" className="flex items-center gap-1.5 text-lg font-semibold">
            Job progress
            <HelpTip label="How job progress works" article="event-day-and-completion">
              The vendor marks the job done from the event date. The booking is completed once the customer confirms
              it went as agreed — if it didn&apos;t, report a problem instead.
            </HelpTip>
          </h2>
          <JobCardPanel
            jobCard={jobCard}
            checklist={checklist}
            viewer={role === "vendor" ? "vendor" : "organiser"}
          />
        </section>
      )}

      <DisputePanel bookingId={booking.id} role={role} disputes={disputes} canOpen={canDispute} />

      {/* Online payments are switched off at launch: customers pay vendors
          directly. Only show Evntly's payment plans once payments are on
          (or for a plan made while they were on). */}
      {status.enabled || plan ? (
      <BookingPayments
        role={role}
        bookingId={booking.id}
        bookingStatus={booking.status}
        eventDate={booking.event_date}
        totalCents={totalCents}
        commissionBps={plan?.commission_bps ?? status.commissionBps}
        paySummary={{
          vendorName: booking.provider_name ?? "the vendor",
          service: categoryLabel(booking.service_type),
          eventDate: formatEventDate(booking.event_date),
        }}
        plan={plan}
        milestones={milestones}
        events={(eventRows ?? []).map((e) => ({
          id: e.id,
          event: e.event,
          actor_role: e.actor_role,
          created_at: e.created_at,
          milestone_name: e.milestone_id ? nameById.get(e.milestone_id) ?? null : null,
        }))}
        paymentsEnabled={status.enabled}
        vendorReady={vendorReady}
      />
      ) : (
        <DirectPaymentNotice role={role} />
      )}
    </div>
    </div>
  );
}

type MemberBooking = {
  id: string;
  provider_id: string;
  provider_name: string | null;
  service_type: string;
  event_date: string;
  event_time: string | null;
  event_address: string | null;
  status: string;
  client_user_id: string | null;
};

// What someone the customer invited sees: the booking, who's planning it,
// and the way into its messages. Nothing that pays, changes or cancels.
async function MemberBookingView({ booking, joined }: { booking: MemberBooking; joined: boolean }) {
  const supabase = await createClient();
  const { data: people } = await supabase.rpc("booking_people", { p_booking_id: booking.id });
  const vendorName = booking.provider_name ?? "the vendor";

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto max-w-2xl px-4 py-8">
        <Link href="/profile/connections" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" aria-hidden /> Connections
        </Link>

        {joined && (
          <p role="status" className="mb-4 rounded-2xl border border-success/30 bg-success/10 px-4 py-3 text-sm">
            You&apos;re in. You can follow this booking and message {vendorName} from here.
          </p>
        )}

        <header className="surface-raised mb-6 rounded-card p-5 sm:p-6">
          <p className="text-eyebrow text-primary-text">{categoryLabel(booking.service_type)}</p>
          <h1 className="mt-1 text-title">{booking.provider_name}</h1>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="size-4" aria-hidden /> {formatEventDate(booking.event_date)}
              {booking.event_time ? ` · ${booking.event_time}` : ""}
            </span>
            {booking.event_address && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-4" aria-hidden /> {booking.event_address}
              </span>
            )}
            <span className="capitalize">Status: {booking.status}</span>
          </div>
          <BookingProgress status={booking.status} className="mt-5" />
          {booking.client_user_id && (
            <div className="mt-4 flex flex-wrap gap-2 text-sm">
              <Link
                href={`/messages/${encodeURIComponent(conversationIdFor(booking.provider_id, booking.client_user_id))}`}
                className="btn-raised inline-flex h-11 items-center gap-1.5 rounded-full px-4 font-semibold"
              >
                <MessageCircle className="size-4" aria-hidden /> Messages
              </Link>
            </div>
          )}
        </header>

        <BookingPeople role="member" bookingId={booking.id} vendorName={vendorName} people={people ?? []} />
      </div>
    </div>
  );
}
