// Sales Manager view of the acquisition funnel: live vendors by category
// against the 40–50 milestone, the day's biggest bottleneck, and the change
// since the oldest snapshot in the window. Rows come from
// admin_category_coverage() / admin_acquisition_snapshots() (migration
// 20261212090000). Pure functions, no I/O.

export const LIVE_GOAL = { min: 40, max: 50 } as const;

export type CoverageRow = {
  category: string;
  min_target: number;
  aim: number;
  max_target: number;
  live: number;
  approved_incomplete: number;
  in_review: number;
  drafts: number;
  interested: number;
  contacted: number;
  researched: number;
  status: "gap" | "thin" | "covered" | "full";
};

export type SnapshotRow = Omit<CoverageRow, "min_target" | "aim" | "max_target" | "status"> & { snapshot_date: string };

export type RecoveryRow = {
  kind: "in_review" | "approved_incomplete" | "claim_stalled";
  ref_id: string;
  business_name: string;
  category: string | null;
  photos: number | null;
  min_photos: number | null;
  packages: number | null;
  description_ok: boolean | null;
  since: string;
  days_waiting: number;
};

export type Bottleneck = { stage: string; count: number; action: string; categories: string[] };

const n = (v: unknown) => Number(v ?? 0);

export function normaliseCoverage(rows: Record<string, unknown>[]): CoverageRow[] {
  return rows.map((r) => ({
    category: String(r.category),
    min_target: n(r.min_target),
    aim: n(r.aim),
    max_target: n(r.max_target),
    live: n(r.live),
    approved_incomplete: n(r.approved_incomplete),
    in_review: n(r.in_review),
    drafts: n(r.drafts),
    interested: n(r.interested),
    contacted: n(r.contacted),
    researched: n(r.researched),
    status: (["gap", "thin", "covered", "full"].includes(String(r.status)) ? r.status : "gap") as CoverageRow["status"],
  }));
}

export function summariseCoverage(rows: CoverageRow[]) {
  const sum = (k: keyof CoverageRow) => rows.reduce((t, r) => t + n(r[k]), 0);
  const live = sum("live");
  return {
    live,
    goal: LIVE_GOAL,
    toGoal: Math.max(0, LIVE_GOAL.min - live),
    // Headroom: live vendors still needed to reach each category's aim.
    toAims: rows.reduce((t, r) => t + Math.max(0, r.aim - r.live), 0),
    gaps: rows.filter((r) => r.status === "gap").map((r) => r.category),
    approvedIncomplete: sum("approved_incomplete"),
    inReview: sum("in_review"),
    interested: rows.filter((r) => r.status !== "full").reduce((t, r) => t + r.interested, 0),
  };
}

/**
 * The single stage to work on today, nearest to "live" first: our own review
 * queue, then approved listings missing a photo/package, then interested
 * vendors with no listing, then categories that need more leads. Categories
 * already full are ignored.
 */
export function bottleneck(rows: CoverageRow[]): Bottleneck | null {
  const open = rows.filter((r) => r.status !== "full");
  const pick = (k: "in_review" | "approved_incomplete" | "drafts" | "interested") => {
    const cats = open.filter((r) => r[k] > 0).sort((a, b) => b[k] - a[k]);
    return { count: cats.reduce((t, r) => t + r[k], 0), categories: cats.map((r) => r.category) };
  };
  const review = pick("in_review");
  if (review.count) return { stage: "Waiting for our review", action: "Review them in Admin → Vendor Approvals today. No vendor message needed.", ...review };
  const incomplete = pick("approved_incomplete");
  if (incomplete.count) return { stage: "Approved, listing incomplete", action: "Send each one the exact thing missing and offer to set it up with them.", ...incomplete };
  const drafts = pick("drafts");
  if (drafts.count) return { stage: "Listing started, not submitted", action: "Nudge them to finish and submit (reminders run at 24h/72h).", ...drafts };
  const interested = pick("interested");
  if (interested.count) return { stage: "Interested, no listing yet", action: "Ask for permission to prepare their draft, then send the claim link.", ...interested };
  const thin = open.filter((r) => r.contacted + r.researched < 10).map((r) => r.category);
  if (thin.length) return { stage: "Not enough leads", action: "Research new leads in these categories.", count: thin.length, categories: thin };
  return null;
}

/** Live vendors now vs the oldest snapshot in the window, per category and in total. */
export function liveChange(current: CoverageRow[], snapshots: SnapshotRow[]) {
  if (!snapshots.length) return null;
  const first = snapshots.reduce((d, s) => (s.snapshot_date < d ? s.snapshot_date : d), snapshots[0].snapshot_date);
  const base = new Map(snapshots.filter((s) => s.snapshot_date === first).map((s) => [s.category, n(s.live)]));
  const byCategory = new Map(current.map((r) => [r.category, r.live - (base.get(r.category) ?? 0)]));
  return { since: first, total: [...byCategory.values()].reduce((a, b) => a + b, 0), byCategory };
}

/** What the recovery row needs, in plain words. */
export function recoveryNeed(r: RecoveryRow): string {
  if (r.kind === "in_review") return "Waiting for our review";
  if (r.kind === "claim_stalled") return "Claim link sent, not claimed";
  const missing: string[] = [];
  const photos = n(r.photos);
  const min = n(r.min_photos) || 3;
  if (photos < min) missing.push(`${min - photos} more photo${min - photos === 1 ? "" : "s"}`);
  if (n(r.packages) < 1) missing.push("a package");
  if (r.description_ok === false) missing.push("a longer description");
  return missing.length ? `Needs ${missing.join(", ")}` : "Needs a package or quote details";
}
