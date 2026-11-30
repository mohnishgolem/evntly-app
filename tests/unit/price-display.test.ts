import { describe, expect, it } from "vitest";
import { priceSummary, vendorPrice } from "@/lib/pricing-model";
import { moreServiceIdeas, quoteSuggestions } from "@/lib/quote-suggestions";

describe("vendorPrice for quote-priced listings follows the vendor's choice", () => {
  const q = { pricing_model: "quote" };
  it("custom quote by default", () => {
    expect(vendorPrice(q).label).toBe("Contact for pricing");
    expect(vendorPrice({ ...q, price_display: "quote" }).amount).toBeNull();
  });
  it("starting price", () => {
    expect(vendorPrice({ ...q, price_display: "from", price_from: 800 })).toMatchObject({ label: "From $800", amount: 800 });
    expect(priceSummary({ ...q, price_display: "from", price_from: 800 })).toBe("from $800");
  });
  it("estimated range, only from the public figures", () => {
    expect(vendorPrice({ ...q, price_display: "range", public_range_min: 1500, public_range_max: 3000 })).toMatchObject({ label: "$1,500–$3,000 (estimate)", amount: 1500 });
    expect(vendorPrice({ ...q, price_display: "range" }).amount).toBeNull(); // no public figures → quote
  });
  it("packages", () => {
    expect(vendorPrice({ ...q, price_display: "packages" }).label).toBe("See packages");
  });
  it("other pricing models are unchanged", () => {
    expect(vendorPrice({ pricing_model: "hourly", hourly_rate: 150, price_display: "range", public_range_min: 1, public_range_max: 2 }).label).toBe("$150/hr");
  });
});

describe("quote suggestions", () => {
  it("suggests 3 category services, a question and 24 h, ranked by the vendor's own words", () => {
    const s = quoteSuggestions("florist", { eventTypes: ["Wedding"], bio: "We make centrepieces and bouquets for weddings." });
    expect(s.services).toHaveLength(3);
    expect(s.services.slice(0, 2).join(" ")).toMatch(/centrepieces|bouquets/i);
    expect(s.needs).toMatch(/date/i);
    expect(s.needs).toMatch(/wedding/);
    expect(s.replyHours).toBe(24);
  });
  it("never invents beyond the category list and templates; unknown category gets a generic question", () => {
    const s = quoteSuggestions("nonsense", { bio: "award-winning, 20 years" });
    expect(s.services).toEqual([]);
    expect(s.needs).toMatch(/date/i);
  });
  it("tap-to-add ideas exclude what's already chosen", () => {
    expect(moreServiceIdeas("dj", ["DJ for the reception"])).not.toContain("DJ for the reception");
  });
});
