import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/data/user";
import { AdminHeading, AdminMfaRequired } from "@/components/admin-mfa-required";
import { createClient } from "@/lib/supabase/server";
import { categoryLabel } from "@/lib/config";
import {
  bottleneck,
  liveChange,
  normaliseCoverage,
  recoveryNeed,
  summariseCoverage,
  type RecoveryRow,
  type SnapshotRow,
} from "@/lib/acquisition/coverage";

export const metadata: Metadata = { title: "Live vendors", robots: { index: false, follow: false } };

// Daily Sales Manager dashboard: genuine LIVE vendors (approved + complete)
// by category against the 40–50 milestone, the biggest bottleneck and who to
// help today. Read-only; admin + MFA enforced again inside every function.

type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const label = (c: string | null) => (c ? categoryLabel(c) : "Category?");
const statusTone: Record<string, string> = {
  gap: "bg-destructive/10 text-destructive",
  thin: "bg-warning/15",
  covered: "bg-success/15",
  full: "bg-muted text-muted-foreground",
};

async function load() {
  const supabase = await createClient();
  const rpc = supabase.rpc.bind(supabase) as unknown as Rpc;
  const [cov, snaps, rec] = await Promise.all([
    rpc("admin_category_coverage"),
    rpc("admin_acquisition_snapshots", { p_days: 14 }),
    rpc("admin_listing_recovery"),
  ]);
  if (cov.error) return { error: cov.error.message } as const;
  return {
    coverage: normaliseCoverage((cov.data ?? []) as Record<string, unknown>[]),
    snapshots: ((snaps.data ?? []) as SnapshotRow[]).map((s) => ({ ...s, snapshot_date: String(s.snapshot_date) })),
    recovery: (rec.data ?? []) as RecoveryRow[],
  } as const;
}

export default async function AdminLiveVendorsPage() {
  const { needsEnrol } = await requireAdminPage("/admin/live-vendors");
  if (needsEnrol) return <AdminMfaRequired />;
  const data = await load();
  const heading = (
    <AdminHeading
      title="Live vendors"
      description="Approved, complete, genuine listings by category against the 40–50 goal. Updated live; a snapshot is saved every night for the trend."
    />
  );

  if ("error" in data) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8">
        {heading}
        <p className="rounded-2xl bg-warning/15 p-4 text-sm">
          The <code>acquisition_funnel_snapshots</code> migration (20261212090000) isn&apos;t applied yet.
        </p>
      </div>
    );
  }

  const { coverage, snapshots, recovery } = data;
  const s = summariseCoverage(coverage);
  const focus = bottleneck(coverage);
  const change = liveChange(coverage, snapshots);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      {heading}

      <section className="mb-8 grid gap-3 sm:grid-cols-4">
        {[
          [`${s.live}`, `live of ${s.goal.min}–${s.goal.max}`],
          [change ? `${change.total >= 0 ? "+" : ""}${change.total}` : "—", change ? `since ${change.since}` : "no snapshot yet"],
          [`${s.approvedIncomplete + s.inReview}`, "approved or in review, not live"],
          [`${s.interested}`, "interested, open categories"],
        ].map(([value, text]) => (
          <div key={text} className="rounded-2xl border border-border p-4">
            <p className="text-2xl font-bold tabular-nums">{value}</p>
            <p className="text-sm text-muted-foreground">{text}</p>
          </div>
        ))}
      </section>

      {focus && (
        <section className="mb-8 rounded-2xl border border-primary/30 bg-primary/5 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Biggest bottleneck today</p>
          <p className="mt-1 font-semibold">
            {focus.stage}: {focus.count}
          </p>
          <p className="text-sm">{focus.action}</p>
          <p className="mt-1 text-xs text-muted-foreground">{focus.categories.map(label).join(", ")}</p>
        </section>
      )}

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">By category</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                {["Category", "Live", "Aim", "Approved, incomplete", "In review", "Drafts", "Interested", "Contacted", "Researched", ""].map((h) => (
                  <th key={h} className="py-1 pr-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {coverage.map((r) => {
                const delta = change?.byCategory.get(r.category) ?? 0;
                return (
                  <tr key={r.category} className="border-t border-border/60">
                    <td className="py-1.5 pr-2 font-medium">{label(r.category)}</td>
                    <td className="py-1.5 pr-2 tabular-nums font-semibold">
                      {r.live}
                      {delta !== 0 && <span className="ml-1 text-xs font-normal text-success">{delta > 0 ? `+${delta}` : delta}</span>}
                    </td>
                    <td className="py-1.5 pr-2 tabular-nums text-muted-foreground">{r.aim}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.approved_incomplete || ""}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.in_review || ""}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.drafts || ""}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.interested || ""}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.contacted || ""}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.researched || ""}</td>
                    <td className="py-1.5">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${statusTone[r.status]}`}>{r.status}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-semibold">Help today ({recovery.length})</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Closest to live first. Reviews are ours; for the rest, message them on the channel they already use, one nudge per stage. Draft messages go through the outreach drafter and your approval.
        </p>
        {recovery.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody stuck right now.</p>
        ) : (
          <ul className="divide-y divide-border/60 rounded-2xl border border-border">
            {recovery.map((r) => (
              <li key={`${r.kind}-${r.ref_id}`} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
                <span>
                  <span className="font-medium">{r.business_name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{label(r.category)}</span>
                </span>
                <span className="text-xs">
                  {recoveryNeed(r)} · {r.days_waiting}d
                  {r.kind === "in_review" && (
                    <Link href="/admin/approvals" className="ml-2 underline">
                      Review
                    </Link>
                  )}
                  {r.kind === "claim_stalled" && (
                    <Link href="/admin/vendor-drafts" className="ml-2 underline">
                      Draft
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
