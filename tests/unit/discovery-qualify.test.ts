import { describe, expect, it } from "vitest";
import { categoryDemandPoints, qualify, type QualifyInput } from "@/lib/acquisition/discovery/qualify";
import { dailyQueryPlan, SYDNEY_REGIONS } from "@/lib/acquisition/discovery/query-plan";

const NOW = new Date("2026-12-03T00:00:00Z");
const LIVE = { celebrant: 0, florist: 0, caterer: 1, mc: 1, decorator: 1, photographer: 9, dj: 4 };

const base: QualifyInput = {
  category: "celebrant",
  sydneyCoverage: "stated",
  areaDetail: true,
  latestActivity: "2026-11",
  copyrightYear: 2026,
  abn: null,
  website: "https://example-celebrant.com.au/",
  instagram: "https://www.instagram.com/examplecelebrant/",
  facebook: null,
  contactRoutes: ["contact_form", "instagram"],
  pricingPublished: true,
  eventTypes: ["wedding", "naming", "birthday"],
  mobileOrHomeBased: true,
  flags: [],
};

describe("qualify: the 100-point score", () => {
  it("adds the five parts and never passes their caps", () => {
    const q = qualify(base, { now: NOW, liveByCategory: LIVE });
    expect(q.parts.coverage).toBe(25);
    expect(q.parts.activity).toBe(25);
    expect(q.parts.demand).toBe(20);
    expect(q.parts.legitimacy).toBeLessThanOrEqual(15);
    expect(q.parts.suitability).toBeLessThanOrEqual(15);
    expect(q.score).toBe(Object.values(q.parts).reduce((a, b) => a + b, 0));
    expect(q.grade).toBe("A");
    expect(q.disqualified).toBeNull();
  });

  it("scores activity by recency, and a copyright year counts for little", () => {
    const at = (latestActivity: string | null, copyrightYear: number | null) =>
      qualify({ ...base, latestActivity, copyrightYear }, { now: NOW, liveByCategory: LIVE }).parts.activity;
    expect(at("2026-10", null)).toBe(25); // within 90 days
    expect(at("2026-05", null)).toBe(18); // within 12 months
    expect(at("2026", null)).toBe(10); // a year with no month: current-year signal only
    expect(at(null, 2026)).toBe(8); // footer copyright only
    expect(at(null, 2025)).toBe(4);
    expect(at("2016-05", 2014)).toBe(0);
    expect(at(null, null)).toBe(0);
  });

  it("gives category demand from live listings: empty categories score highest", () => {
    expect(categoryDemandPoints(0)).toBe(20);
    expect(categoryDemandPoints(1)).toBe(14);
    expect(categoryDemandPoints(2)).toBe(10);
    expect(categoryDemandPoints(4)).toBe(5);
    expect(categoryDemandPoints(9)).toBe(0);
    expect(qualify({ ...base, category: "photographer" }, { now: NOW, liveByCategory: LIVE }).parts.demand).toBe(0);
  });

  it("only counts an ABN that passes the checksum", () => {
    const good = qualify({ ...base, abn: "51 824 753 556" }, { now: NOW, liveByCategory: LIVE });
    const bad = qualify({ ...base, abn: "51 824 753 557" }, { now: NOW, liveByCategory: LIVE });
    expect(good.parts.legitimacy - bad.parts.legitimacy).toBe(5);
    expect(good.abnStatus).toBe("on_site_checksum_ok");
    expect(bad.abnStatus).toBe("on_site_checksum_failed");
    expect(qualify(base, { now: NOW, liveByCategory: LIVE }).abnStatus).toBe("not_found");
  });

  it("rewards private-event fit beyond weddings", () => {
    const weddingsOnly = qualify({ ...base, eventTypes: ["wedding"] }, { now: NOW, liveByCategory: LIVE });
    const parties = qualify({ ...base, eventTypes: ["wedding", "birthday", "engagement", "kids"] }, { now: NOW, liveByCategory: LIVE });
    expect(parties.parts.suitability).toBeGreaterThan(weddingsOnly.parts.suitability);
  });

  it("disqualifies outside Sydney, closing, unreadable and placeholder sites", () => {
    const opts = { now: NOW, liveByCategory: LIVE };
    expect(qualify({ ...base, sydneyCoverage: "outside" }, opts).disqualified).toMatch(/outside/i);
    expect(qualify({ ...base, closing: true }, opts).disqualified).toMatch(/closing/i);
    expect(qualify({ ...base, unreadable: "HTTP 403" }, opts).disqualified).toMatch(/403/);
    expect(qualify({ ...base, placeholder: true }, opts).disqualified).toMatch(/placeholder/i);
    expect(qualify({ ...base, closing: true }, opts).grade).toBe("X");
  });

  it("a no-marketing notice blocks outreach but not the research record", () => {
    const q = qualify({ ...base, noUnsolicitedMarketing: true }, { now: NOW, liveByCategory: LIVE });
    expect(q.outreachAllowed).toBe(false);
    expect(q.disqualified).toBeNull();
  });

  it("grades A ≥ 75, B 55–74, C below", () => {
    const opts = { now: NOW, liveByCategory: LIVE };
    const c = qualify({ ...base, category: "photographer", latestActivity: null, copyrightYear: null, sydneyCoverage: "implied", eventTypes: ["wedding"], pricingPublished: false }, opts);
    expect(c.score).toBeLessThan(55);
    expect(c.grade).toBe("C");
  });

  it("explains each part in words", () => {
    const q = qualify(base, { now: NOW, liveByCategory: LIVE });
    expect(q.reasons.length).toBeGreaterThanOrEqual(5);
  });
});

describe("dailyQueryPlan", () => {
  it("orders categories by gap and rotates regions day by day, within the cap", () => {
    const day1 = dailyQueryPlan({ liveByCategory: LIVE, day: 0, maxQueries: 20 });
    const day2 = dailyQueryPlan({ liveByCategory: LIVE, day: 1, maxQueries: 20 });
    expect(day1.length).toBe(20);
    expect(day1[0].category).not.toBe("photographer");
    expect(day1.filter((q) => q.category === "photographer")).toHaveLength(0);
    expect(day1[0].region).not.toBe(day2[0].region);
    expect(new Set(day1.map((q) => q.query)).size).toBe(day1.length);
  });

  it("covers every region over a cycle", () => {
    const seen = new Set<string>();
    for (let d = 0; d < SYDNEY_REGIONS.length; d++) for (const q of dailyQueryPlan({ liveByCategory: LIVE, day: d, maxQueries: 20 })) seen.add(q.region);
    expect(seen.size).toBe(SYDNEY_REGIONS.length);
  });
});
