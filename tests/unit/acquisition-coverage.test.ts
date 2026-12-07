import { describe, expect, it } from "vitest";
import { bottleneck, liveChange, normaliseCoverage, recoveryNeed, summariseCoverage, type CoverageRow } from "@/lib/acquisition/coverage";

const row = (category: string, p: Partial<CoverageRow> = {}): CoverageRow => ({
  category, min_target: 3, aim: 4, max_target: 5, live: 0, approved_incomplete: 0, in_review: 0, drafts: 0,
  interested: 0, contacted: 0, researched: 0, status: "gap", ...p,
});

describe("acquisition coverage", () => {
  it("normalises string counts from Postgres", () => {
    const [r] = normaliseCoverage([{ category: "dj", live: "2", aim: "4", status: "weird" }]);
    expect(r).toMatchObject({ category: "dj", live: 2, aim: 4, interested: 0, status: "gap" });
  });

  it("summarises live vs the 40–50 goal and ignores interest in full categories", () => {
    const s = summariseCoverage([row("photographer", { live: 8, aim: 5, interested: 27, status: "full" }), row("dj", { live: 2, interested: 4 })]);
    expect(s).toMatchObject({ live: 10, toGoal: 30, toAims: 2, interested: 4, gaps: ["dj"] });
  });

  it("picks the stage nearest to live first", () => {
    const rows = [row("dj", { approved_incomplete: 2, interested: 4 }), row("florist", { in_review: 1 }), row("photographer", { in_review: 3, status: "full" })];
    expect(bottleneck(rows)).toMatchObject({ stage: "Waiting for our review", count: 1, categories: ["florist"] });
    rows[1].in_review = 0;
    expect(bottleneck(rows)).toMatchObject({ stage: "Approved, listing incomplete", count: 2, categories: ["dj"] });
    rows[0].approved_incomplete = 0;
    expect(bottleneck(rows)).toMatchObject({ stage: "Interested, no listing yet", count: 4 });
    rows[0].interested = 0;
    expect(bottleneck(rows)?.stage).toBe("Not enough leads");
  });

  it("measures live change since the oldest snapshot", () => {
    const snaps = [
      { snapshot_date: "2026-12-01", category: "dj", live: 1, approved_incomplete: 0, in_review: 0, drafts: 0, interested: 0, contacted: 0, researched: 0 },
      { snapshot_date: "2026-12-06", category: "dj", live: 2, approved_incomplete: 0, in_review: 0, drafts: 0, interested: 0, contacted: 0, researched: 0 },
    ];
    const c = liveChange([row("dj", { live: 3 }), row("mc", { live: 1 })], snaps)!;
    expect(c).toMatchObject({ since: "2026-12-01", total: 3 });
    expect(c.byCategory.get("dj")).toBe(2);
    expect(liveChange([], [])).toBeNull();
  });

  it("says exactly what a stuck listing is missing", () => {
    const base = { ref_id: "x", business_name: "B", category: "dj", since: "", days_waiting: 2 };
    expect(recoveryNeed({ ...base, kind: "approved_incomplete", photos: 1, min_photos: 3, packages: 0, description_ok: true })).toBe("Needs 2 more photos, a package");
    expect(recoveryNeed({ ...base, kind: "approved_incomplete", photos: 3, min_photos: 3, packages: 1, description_ok: false })).toBe("Needs a longer description");
    expect(recoveryNeed({ ...base, kind: "claim_stalled", photos: null, min_photos: null, packages: null, description_ok: null })).toMatch(/not claimed/);
  });
});
