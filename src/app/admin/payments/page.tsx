import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { AdminHeading, AdminMfaRequired } from "@/components/admin-mfa-required";
import { LaunchOfferSwitch, MilestoneAdminActions, PaymentsSwitch, ReconcilePanel, VendorTopupAction } from "@/components/payments/admin-payment-actions";
import { getLaunchOfferStatus, getPaymentsStatus, getWebhookHealth, type WebhookHealth } from "@/lib/payments/server";
import { LAUNCH_OFFER_ENDS_AT, LAUNCH_OFFER_MIN_TOTAL_CENTS } from "@/lib/payments/launch-offer";
import { commissionCents, formatAud } from "@/lib/payments/money";
import { adminCanRefund, milestoneStage } from "@/lib/payments/status";

export const metadata: Metadata = {
  title: "Payments",
  robots: { index: false, follow: false },
};

export default async function AdminPaymentsPage() {
  const { needsEnrol } = await requireAdminPage("/admin/payments");
  if (needsEnrol) return <AdminMfaRequired />;

  // Admin reads go through RLS (is_admin() with aal2), not the service role.
  const supabase = await createClient();
  const [status, offer, health, { data: plans }, { data: milestones }, { data: problemEvents }, { data: audit }, { data: offerRows }] = await Promise.all([
    getPaymentsStatus(),
    getLaunchOfferStatus(),
    getWebhookHealth().catch(() => null),
    supabase.from("payment_plans").select("id, booking_id, status, commission_bps"),
    supabase
      .from("payment_milestones")
      .select("id, plan_id, kind, name, amount_cents, discount_cents, refunded_cents, work_status, funding_status, payout_status, last_error, updated_at")
      .order("updated_at", { ascending: false })
      .limit(200),
    // Refund attempts that failed, and whether a refund landed afterwards.
    supabase
      .from("payment_events")
      .select("milestone_id, event, created_at, detail")
      .in("event", ["refund_failed", "reversal_failed", "refunded", "partially_refunded"])
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("admin_audit_log")
      .select("id, created_at, actor_user_id, action, target_table, target_id, new_value")
      .like("action", "payments.%")
      .order("created_at", { ascending: false })
      .limit(30),
    // Launch-offer payments and what Evntly owes each vendor for them.
    supabase
      .from("payment_milestones")
      .select("id, plan_id, name, amount_cents, discount_cents, funding_status, payout_status, vendor_topup_status, vendor_topup_paid_at, funded_at")
      .gt("discount_cents", 0)
      .not("vendor_topup_status", "is", null)
      .order("funded_at", { ascending: true }),
  ]);
  const offerBookingIds = [...new Set((offerRows ?? []).map((m) => planById0(plans, m.plan_id)).filter((id): id is string => !!id))];
  const { data: offerBookings } = offerBookingIds.length
    ? await supabase.from("bookings").select("id, provider_name").in("id", offerBookingIds)
    : { data: [] as { id: string; provider_name: string | null }[] };
  const vendorOf = new Map((offerBookings ?? []).map((b) => [b.id, b.provider_name]));
  const actorIds = [...new Set((audit ?? []).map((a) => a.actor_user_id).filter((id): id is string => !!id))];
  const { data: actors } = actorIds.length ? await supabase.from("users").select("id, email").in("id", actorIds) : { data: [] };
  const actorEmail = new Map((actors ?? []).map((u) => [u.id, u.email]));
  const planById = new Map((plans ?? []).map((p) => [p.id, p]));
  const all = milestones ?? [];

  // A refund is unresolved when its latest attempt failed (newest event first),
  // or the vendor's payout was taken back but the customer isn't refunded yet.
  const latestRefundEvent = new Map<string, string>();
  for (const e of problemEvents ?? []) if (e.milestone_id && !latestRefundEvent.has(e.milestone_id)) latestRefundEvent.set(e.milestone_id, e.event);
  const unresolvedRefund = (m: (typeof all)[number]) =>
    ["refund_failed", "reversal_failed"].includes(latestRefundEvent.get(m.id) ?? "") ||
    (m.payout_status === "reversed" && (m.funding_status === "funded" || m.funding_status === "partially_refunded"));

  const groups = [
    { key: "disputes", title: "Disputes", items: all.filter((m) => m.work_status === "disputed") },
    { key: "refunds", title: "Unresolved refunds", items: all.filter(unresolvedRefund) },
    { key: "transfers", title: "Failed payouts to vendors", items: all.filter((m) => m.payout_status === "failed") },
    { key: "payments", title: "Failed customer payments", items: all.filter((m) => m.funding_status === "failed") },
  ];
  const attention = [...new Map(groups.flatMap((g) => g.items).map((m) => [m.id, m])).values()];
  const held = all.filter((m) => (m.funding_status === "funded" || m.funding_status === "partially_refunded") && m.payout_status !== "paid");
  const heldCents = held.reduce((s, m) => s + m.amount_cents - m.discount_cents - (m.refunded_cents ?? 0), 0);
  const commission = all
    .filter((m) => m.payout_status === "paid")
    // Commission on what was kept: refunds give back Evntly's share of the refunded part.
    .reduce((s, m) => s + commissionCents(m.amount_cents - (m.refunded_cents ?? 0), planById.get(m.plan_id)?.commission_bps ?? 700), 0);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <AdminHeading title="Payments" description="Stripe Connect milestone payments." />

      <section className="mb-6 rounded-2xl border border-border p-5">
        <p className="mb-1 font-semibold">
          Online payments are {status.enabled ? "on" : "off"}
          {status.testMode && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">Test mode</span>}
        </p>
        <p className="mb-3 text-sm text-muted-foreground">
          Commission {status.commissionBps / 100}% · Stripe card fees come out of Evntly&apos;s share.
        </p>
        <PaymentsSwitch
          enabled={status.enabled}
          canEnable={!!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_WEBHOOK_SECRET}
          reason={status.reason}
        />
      </section>

      <LaunchOfferPanel
        offer={offer}
        rows={(offerRows ?? []).map((m) => ({ ...m, vendor: vendorOf.get(planById0(plans, m.plan_id) ?? "") ?? null, bookingId: planById0(plans, m.plan_id) }))}
      />

      {health && <WebhookHealthPanel health={health} />}

      <div className="mb-8 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border p-4">
          <p className="text-2xl font-bold tabular-nums">{formatAud(heldCents)}</p>
          <p className="text-sm text-muted-foreground">Held, awaiting release ({held.length})</p>
        </div>
        <div className="rounded-2xl border border-border p-4">
          <p className="text-2xl font-bold tabular-nums">{formatAud(commission)}</p>
          <p className="text-sm text-muted-foreground">Commission earned (before Stripe fees)</p>
        </div>
        <div className="rounded-2xl border border-border p-4">
          <p className="text-2xl font-bold tabular-nums">{attention.length}</p>
          <p className="text-sm text-muted-foreground">Need attention</p>
        </div>
      </div>

      <section className="mb-8" aria-labelledby="attention-heading">
        <h2 id="attention-heading" className="mb-3 text-lg font-semibold">
          Needs attention
        </h2>
        {attention.length === 0 ? (
          <p className="text-sm text-muted-foreground">No disputes, unresolved refunds or failed payments.</p>
        ) : (
          <div className="space-y-5">
            {groups
              .filter((g) => g.items.length > 0)
              .map((g) => (
                <div key={g.key}>
                  <h3 className="mb-2 text-sm font-semibold">
                    {g.title} <span className="font-normal text-muted-foreground">({g.items.length})</span>
                  </h3>
                  <ul className="space-y-3">
                    {g.items.map((m) => (
                      <li key={m.id} className="rounded-2xl border border-border p-4 text-sm">
                        <div className="flex justify-between gap-3">
                          <Link
                            href={`/bookings/${planById.get(m.plan_id)?.booking_id}`}
                            className="font-medium underline-offset-2 hover:underline"
                          >
                            {m.name}
                          </Link>
                          <span className="tabular-nums">{formatAud(m.amount_cents)}</span>
                        </div>
                        <p className="text-muted-foreground">
                          {milestoneStage(m, "admin").label}
                          {m.refunded_cents > 0 && ` · ${formatAud(m.refunded_cents)} refunded`}
                          {g.key === "refunds" && latestRefundEvent.get(m.id) === "reversal_failed" && " · taking back the payout failed"}
                          {g.key === "refunds" && latestRefundEvent.get(m.id) === "refund_failed" && " · the refund to the customer failed"}
                        </p>
                        {m.last_error && <p className="mt-1 text-xs text-destructive">{m.last_error}</p>}
                        <MilestoneAdminActions
                          milestoneId={m.id}
                          disputed={m.work_status === "disputed"}
                          payoutFailed={m.payout_status === "failed"}
                          refundable={adminCanRefund(m)}
                          refundableCents={m.amount_cents - m.discount_cents - m.refunded_cents}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </section>

      <section className="mb-8" aria-labelledby="reconcile-heading">
        <h2 id="reconcile-heading" className="mb-1 text-lg font-semibold">
          Stripe reconciliation
        </h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Checks that what Evntly recorded (paid, refunded, disputed, paid out, taken back) matches Stripe.
        </p>
        <ReconcilePanel />
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Recent payments</h2>
        {all.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-secondary text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Milestone</th>
                  <th className="px-4 py-2 font-medium">Stage</th>
                  <th className="px-4 py-2 text-right font-medium">Amount</th>
                  <th className="px-4 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {all.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2">
                      <Link href={`/bookings/${planById.get(m.plan_id)?.booking_id}`} className="hover:underline">
                        {m.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{milestoneStage(m, "admin").label}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatAud(m.amount_cents)}</td>
                    <td className="px-4 py-2">
                      {/* Disputes and failed payouts are handled under Needs attention. */}
                      {adminCanRefund(m) && m.work_status !== "disputed" && m.payout_status !== "failed" && (
                        <MilestoneAdminActions
                          milestoneId={m.id}
                          disputed={false}
                          payoutFailed={false}
                          refundable
                          refundableCents={m.amount_cents - m.discount_cents - m.refunded_cents}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-8" aria-labelledby="audit-heading">
        <h2 id="audit-heading" className="mb-3 text-lg font-semibold">
          Admin actions
        </h2>
        {(audit ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No admin payment actions yet.</p>
        ) : (
          <ol className="divide-y divide-border rounded-2xl border border-border text-sm">
            {(audit ?? []).map((a) => {
              const v = (a.new_value ?? {}) as Record<string, unknown>;
              return (
                <li key={a.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-2">
                  <span>
                    <span className="font-medium">{AUDIT_LABEL[a.action] ?? a.action.replace("payments.", "")}</span>
                    {typeof v.reason === "string" && <span className="text-muted-foreground"> · {v.reason}</span>}
                    {typeof v.error === "string" && <span className="text-destructive"> · failed: {v.error.slice(0, 120)}</span>}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {actorEmail.get(a.actor_user_id ?? "") ?? "unknown admin"} · {when(a.created_at)}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

const AUDIT_LABEL: Record<string, string> = {
  "payments.refund": "Refunded in full",
  "payments.partial_refund": "Partial refund",
  "payments.retry_payout": "Retried a payout",
  "payments.resolve_dispute_release": "Resolved a dispute: released",
  "payments.switch_on": "Switched online payments on",
  "payments.switch_off": "Switched online payments off",
};

const HEALTH_STYLE: Record<WebhookHealth["status"], { label: string; className: string }> = {
  healthy: { label: "Healthy", className: "bg-success/15 text-success-text" },
  idle: { label: "Quiet", className: "bg-muted text-muted-foreground" },
  degraded: { label: "Needs a look", className: "bg-warning/15 text-warning" },
  failing: { label: "Failing", className: "bg-destructive/10 text-destructive-text" },
};

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }) : "never";
}

function WebhookHealthPanel({ health }: { health: WebhookHealth }) {
  const style = HEALTH_STYLE[health.status];
  return (
    <section aria-labelledby="webhook-health" className="mb-6 rounded-2xl border border-border p-5">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 id="webhook-health" className="font-semibold">
          Stripe webhooks
        </h2>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style.className}`}>{style.label}</span>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{health.summary}</p>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Last processed</dt>
          <dd>{when(health.lastEventAt)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Last refused</dt>
          <dd>
            {when(health.lastRejectionAt)}
            {health.lastRejectionReason ? ` (${health.lastRejectionReason})` : ""}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Refused, 24h</dt>
          <dd className="tabular-nums">{health.rejections24h}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Failed to process, 24h</dt>
          <dd className="tabular-nums">{health.processingErrors24h}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Payments missing their webhook</dt>
          <dd className="tabular-nums">{health.missingWebhooks}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Payment forms opened, 7d</dt>
          <dd className="tabular-nums">{health.checkoutsStarted7d}</dd>
        </div>
      </dl>
    </section>
  );
}

function planById0(plans: { id: string; booking_id: string }[] | null, planId: string) {
  return (plans ?? []).find((p) => p.id === planId)?.booking_id ?? null;
}

const TOPUP_LABEL: Record<string, string> = {
  owed: "Owed to vendor",
  paid: "Sent",
  cancelled: "Not owed (refunded)",
  recover: "Refunded after sending: get it back",
};

function LaunchOfferPanel({
  offer,
  rows,
}: {
  offer: Awaited<ReturnType<typeof getLaunchOfferStatus>>;
  rows: {
    id: string;
    name: string;
    amount_cents: number;
    discount_cents: number;
    vendor_topup_status: string | null;
    vendor_topup_paid_at: string | null;
    funding_status: string;
    payout_status: string;
    vendor: string | null;
    bookingId: string | null;
  }[];
}) {
  const owedCents = rows.filter((r) => r.vendor_topup_status === "owed").reduce((s, r) => s + r.discount_cents, 0);
  const ends = LAUNCH_OFFER_ENDS_AT.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Sydney" });
  return (
    <section className="mb-6 rounded-2xl border border-border p-5" aria-labelledby="launch-offer-heading">
      <p id="launch-offer-heading" className="mb-1 font-semibold">
        Launch offer: {formatAud(offer.cents)} off is {offer.enabled ? "on" : "off"}
      </p>
      <p className="mb-3 text-sm text-muted-foreground">
        {offer.taken} of {offer.cap} places taken (paid, or in an open checkout) · bookings of{" "}
        {formatAud(LAUNCH_OFFER_MIN_TOTAL_CENTS)} or more paid before {ends} · not on a vendor&apos;s own listing · Evntly
        sends each vendor the {formatAud(offer.cents)} by bank transfer
        {owedCents > 0 && <> · <b className="text-foreground">{formatAud(owedCents)} owed now</b></>}
      </p>
      <LaunchOfferSwitch enabled={offer.enabled} />
      {rows.length > 0 && (
        <ul className="mt-4 divide-y divide-border text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="font-medium">
                  {r.bookingId ? (
                    <Link href={`/bookings/${r.bookingId}`} className="hover:underline">
                      {r.vendor ?? "Vendor"} · {r.name}
                    </Link>
                  ) : (
                    r.name
                  )}
                </p>
                <p className="text-muted-foreground">
                  {formatAud(r.discount_cents)} · {TOPUP_LABEL[r.vendor_topup_status ?? ""] ?? r.vendor_topup_status}
                  {r.vendor_topup_status === "owed" && r.payout_status !== "paid" && " · send once the payout is released"}
                  {r.vendor_topup_paid_at && <> · sent {new Date(r.vendor_topup_paid_at).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney" })}</>}
                  {" · "}payment {r.funding_status.replace("_", " ")}, payout {r.payout_status.replace("_", " ")}
                </p>
              </div>
              {r.vendor_topup_status === "owed" && r.payout_status === "paid" && <VendorTopupAction milestoneId={r.id} mode="paid" />}
              {r.vendor_topup_status === "recover" && <VendorTopupAction milestoneId={r.id} mode="recovered" />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
