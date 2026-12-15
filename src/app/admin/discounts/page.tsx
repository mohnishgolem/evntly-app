import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { AdminHeading, AdminMfaRequired } from "@/components/admin-mfa-required";
import { CreateDiscountCodeForm, DiscountCodeToggle, ReferralSettingsForm } from "@/components/payments/admin-discounts";
import { getPaymentsStatus } from "@/lib/payments/server";
import { getReferralSettings } from "@/lib/data/referrals";
import { formatAud } from "@/lib/payments/money";

export const metadata: Metadata = {
  title: "Discounts",
  robots: { index: false, follow: false },
};

const IN_USE = ["processing", "funded", "partially_refunded"];

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }) : null;
}

export default async function AdminDiscountsPage() {
  const { needsEnrol } = await requireAdminPage("/admin/discounts");
  if (needsEnrol) return <AdminMfaRequired />;

  // Admin reads go through RLS (is_admin() with aal2).
  const supabase = await createClient();
  const [{ data: codes }, { data: used }, { data: credits }, { count: referralCount }, payments, referrals] = await Promise.all([
    supabase.from("discount_codes").select("*").order("created_at", { ascending: false }),
    supabase
      .from("payment_milestones")
      .select("discount_kind, discount_code_id, discount_cents, funding_status")
      .gt("discount_cents", 0)
      .in("discount_kind", ["code", "referral", "credit"]),
    supabase.from("customer_credits").select("amount_cents"),
    supabase.from("referrals").select("id", { count: "exact", head: true }),
    getPaymentsStatus(),
    getReferralSettings(),
  ]);

  const paid = (used ?? []).filter((m) => IN_USE.includes(m.funding_status));
  const usesByCode = new Map<string, { uses: number; cents: number }>();
  for (const m of paid) {
    if (!m.discount_code_id) continue;
    const u = usesByCode.get(m.discount_code_id) ?? { uses: 0, cents: 0 };
    usesByCode.set(m.discount_code_id, { uses: u.uses + 1, cents: u.cents + m.discount_cents });
  }
  const totalByKind = (k: string) => paid.filter((m) => m.discount_kind === k).reduce((s, m) => s + m.discount_cents, 0);
  const creditGiven = (credits ?? []).reduce((s, c) => s + c.amount_cents, 0);
  const nowMs = new Date().getTime();
  const pct = `${(payments.commissionBps / 100).toLocaleString("en-AU", { maximumFractionDigits: 1 })}%`;

  return (
    <div className="space-y-8">
      <AdminHeading title="Discounts" />
      <p className="max-w-2xl text-sm text-muted-foreground">
        Discount codes, referral welcomes and Evntly credit come out of Evntly&apos;s commission ({pct}) on each payment and are capped at it, so
        vendors are always paid their full share by Stripe and nothing is owed by bank. Evntly still pays Stripe&apos;s card fee. One discount per
        payment: the customer gets whichever saves most, including the $50 launch offer.
      </p>

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ["Codes (paid)", formatAud(totalByKind("code"))],
          ["Referral welcomes (paid)", formatAud(totalByKind("referral"))],
          ["Credit spent", formatAud(totalByKind("credit"))],
          ["Credit given / referrals", `${formatAud(creditGiven)} · ${referralCount ?? 0}`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl surface-raised px-4 py-3">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Referrals</h2>
        <div className="rounded-2xl surface-raised p-5">
          <ReferralSettingsForm
            enabled={referrals.enabled}
            friendDollars={referrals.friendCents / 100}
            rewardDollars={referrals.rewardCents / 100}
            minTotalDollars={referrals.minTotalCents / 100}
          />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">New discount code</h2>
        <div className="rounded-2xl surface-raised p-5">
          <CreateDiscountCodeForm />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Codes</h2>
        {!codes?.length ? (
          <p className="text-sm text-muted-foreground">No codes yet.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl surface-raised">
            {codes.map((c) => {
              const u = usesByCode.get(c.id) ?? { uses: 0, cents: 0 };
              const expired = !!c.expires_at && new Date(c.expires_at).getTime() <= nowMs;
              return (
                <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[15px] font-semibold">
                      {c.code}{" "}
                      <span className="font-sans text-sm font-normal text-muted-foreground">
                        · {c.kind === "fixed" ? formatAud(c.amount_cents ?? 0) : `${(c.percent_bps ?? 0) / 100}%`} off
                        {!c.active ? " · off" : expired ? " · expired" : ""}
                      </span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {u.uses}
                      {c.max_redemptions ? ` of ${c.max_redemptions}` : ""} used · {formatAud(u.cents)} given
                      {c.min_total_cents > 0 && ` · bookings ${formatAud(c.min_total_cents)}+`}
                      {c.first_booking_only && " · first booking only"}
                      {c.starts_at && ` · from ${when(c.starts_at)}`}
                      {c.expires_at && ` · until ${when(c.expires_at)}`}
                    </p>
                    {c.note && <p className="text-sm text-muted-foreground">{c.note}</p>}
                  </div>
                  <DiscountCodeToggle codeId={c.id} active={c.active} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
