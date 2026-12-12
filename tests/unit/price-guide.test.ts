import { describe, expect, it } from "vitest";
import {
  buildPriceGuide,
  guideRows,
  median,
  priceGuideCategories,
  priceGuideHeading,
  priceGuidePath,
  priceGuideSummary,
  priceGuideTitle,
  type GuideListing,
  type GuidePackage,
} from "@/lib/price-guide";

const listing = (over: Partial<GuideListing> & { id: string }): GuideListing => ({
  name: `Vendor ${over.id}`,
  service_type: "photographer",
  is_demo: false,
  pricing_model: "quote",
  ...over,
});
const pkg = (provider_id: string, dollars: number, included_hours: number | null = null): GuidePackage => ({
  provider_id,
  price_cents: dollars * 100,
  included_hours,
});

describe("price guide rows", () => {
  it("uses the lowest public figure: hourly rate × minimum hours, base price or package", () => {
    const rows = guideRows(
      [
        listing({ id: "a", pricing_model: "hourly", hourly_rate: 150, min_booking_hours: 3 }),
        listing({ id: "b", pricing_model: "from", base_price: 620 }),
        listing({ id: "c", pricing_model: "quote" }),
        listing({ id: "d", pricing_model: "quote", price_display: "range", public_range_min: 900, public_range_max: 1500 }),
      ],
      [pkg("a", 600, 2), pkg("b", 900), pkg("c", 1200, 6)]
    );
    expect(rows.map((r) => [r.id, r.startingPrice])).toEqual([
      ["a", 450],
      ["b", 620],
      ["d", 900],
      ["c", 1200],
    ]);
    expect(rows[0]).toMatchObject({ hourlyRate: 150, packageCount: 1, packageRange: [600, 600] });
  });

  it("skips sample listings, quote-only listings with nothing public, and add-on packages", () => {
    const rows = guideRows(
      [listing({ id: "demo", is_demo: true, pricing_model: "fixed", base_price: 500 }), listing({ id: "q" })],
      [pkg("q", 25), pkg("demo", 500)]
    );
    expect(rows).toEqual([]);
  });

  it("never shows the private quote range", () => {
    // price_display "quote" means the vendor keeps their figures private.
    const rows = guideRows([listing({ id: "p", price_display: "quote", public_range_min: 300, public_range_max: 600 })], []);
    expect(rows).toEqual([]);
  });
});

describe("price guide", () => {
  const listings = ["a", "b", "c", "d", "e"].map((id, i) =>
    listing({ id, pricing_model: "fixed", base_price: (i + 1) * 100 })
  );
  listings.push(listing({ id: "quote-only" }));
  listings.push(listing({ id: "dj", service_type: "dj", pricing_model: "fixed", base_price: 50 }));

  it("summarises starting prices and counts quote-only listings", () => {
    const g = buildPriceGuide("photographer", listings, [pkg("a", 250), pkg("dj", 999)])!;
    expect(g.rows).toHaveLength(5);
    expect(g.quoteOnlyCount).toBe(1);
    expect(g.starting).toEqual({ min: 100, median: 300, max: 500 });
    expect(g.packages).toEqual({ min: 250, median: 250, max: 250, count: 1 });
    expect(priceGuideSummary(g, "photographers")).toBe(
      "Across 5 Sydney photographers listed on Evntly, starting prices run from $100 to $500, and the middle starting price is $300."
    );
  });

  it("has no guide below four priced listings", () => {
    expect(buildPriceGuide("dj", listings, [])).toBeNull();
    expect(priceGuideCategories(listings, [])).toEqual(["photographer"]);
  });

  it("takes the median of an even count as the midpoint", () => {
    expect(median([100, 400, 200, 300])).toBe(250);
  });
});

describe("price guide wording", () => {
  it("asks the question people search", () => {
    expect(priceGuideHeading("photographer")).toBe("How much does a photographer cost in Sydney?");
    expect(priceGuideHeading("mc")).toBe("How much does an MC cost in Sydney?");
    expect(priceGuideHeading("decorator")).toBe("How much does an event decorator cost in Sydney?");
    expect(priceGuideHeading("dj")).toBe("How much does a DJ cost in Sydney?");
    expect(priceGuideTitle("dj")).toBe("DJ Prices in Sydney");
    expect(priceGuidePath("videographer")).toBe("/sydney/videographers/prices");
  });
});
