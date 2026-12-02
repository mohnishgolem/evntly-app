import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Reporting must exclude test, demo and internal accounts the SAME way
// everywhere. Current queries share one canonical block word for word; legacy
// queries keep their own row-level form (so history doesn't move) but must
// carry every rule. Behaviour is checked with synthetic fixtures in
// tests/e2e/real-supabase/reporting-fixtures.sh.
const read = (p: string) => readFileSync(p, "utf8");
const block = (s: string) => {
  const a = s.indexOf("-- BEGIN canonical test accounts");
  const b = s.indexOf("-- END canonical test accounts");
  return a >= 0 && b > a ? s.slice(a, b) : null;
};

const KPIS = ".claude/skills/evntly-acquisition-truth/sql/vendor_kpis.sql";
const CURRENT = [KPIS, "docs/vendor-acquisition/claim-first-funnel.sql"];
const LEGACY = [
  ".claude/skills/evntly-acquisition-truth/sql/verified_vendors.sql",
  ".claude/skills/evntly-acquisition-truth/sql/daily_by_source.sql",
  ".claude/skills/evntly-acquisition-truth/sql/incomplete_listings.sql",
];
const RULES = [
  "u.role = 'admin'",
  "is_demo",
  "= 'evntlyapp.com'",
  "~ '^example\\.(com|net|org)$'",
  "~ '\\.(test|invalid|example|localhost)$'",
  "~ '\\+(qa|test)'",
  "ilike 'qa%'",
  "~* '(^|[^a-z])(qa|test)([^a-z]|$)'",
  "75ff584a-0dc5-41cc-b69e-566f4bd731fa",
];

describe("reporting SQL: one exclusion method", () => {
  const canonical = block(read(KPIS));
  it("vendor_kpis.sql has the canonical block with every rule", () => {
    expect(canonical).not.toBeNull();
    for (const r of RULES) expect(canonical).toContain(r);
  });
  it.each(CURRENT)("%s uses the canonical block word for word", (f) => {
    expect(block(read(f))).toBe(canonical);
  });
  it.each(LEGACY)("%s (legacy) carries every rule", (f) => {
    const s = read(f);
    for (const r of RULES) expect(s).toContain(r);
  });
});

describe("reporting SQL: accuracy rules", () => {
  const kpis = read(KPIS);
  it("never counts a listing without a postcode as Sydney", () => {
    expect(kpis).toContain("else 'unknown'");
    expect(kpis).toMatch(/KPI: published, Sydney postcode'.*location = 'sydney'/);
    expect(kpis).not.toMatch(/postcode is null or/);
  });
  it("keeps the legacy completed definition", () => {
    expect(kpis).toContain("legacy completed (pre 2 Dec: approved + 3 photos + package)");
  });
  it("labels every number with its unit", () => {
    for (const u of ["'prospects'", "'accounts'", "'businesses'"]) expect(kpis).toContain(u);
  });
  it("pilot scorecard starts from the selected cohort (not from drafts)", () => {
    const sc = read("docs/vendor-acquisition/claim-first-pilot-scorecard.sql");
    expect(sc).toMatch(/with cohort\(prospect_id\)/);
    expect(sc).toMatch(/from p\s+left join d on d\.prospect_id = p\.id/);
    expect(sc).toContain("when denom > 0");
  });
  it("pilot scorecard reports the 7-of-10 'finished without our help' pass mark", () => {
    const sc = read("docs/vendor-acquisition/claim-first-pilot-scorecard.sql");
    expect(sc).toContain("'finished without our help (submitted, no staff)', count(*) filter (where submitted and not needed_staff), count(*) filter (where invited)");
  });
});
