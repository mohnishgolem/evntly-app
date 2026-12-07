import { describe, expect, it } from "vitest";
import {
  FEATURED_CATEGORIES,
  LAUNCH_CATEGORIES,
  VENDOR_CATEGORIES,
  categoryLabel,
  categoryPlural,
  isLaunchCategory,
  isVendorCategory,
} from "@/lib/config";
import { categoryNoun } from "@/lib/planner/checklist";
import { categoryPluralNoun } from "@/lib/planner/recommendations";
import { categoryPath, categoryTitle } from "@/lib/seo";

describe("launch categories", () => {
  it("feature the Ecosystem Strategy focus set", () => {
    expect(FEATURED_CATEGORIES).toEqual(["photographer", "decorator", "dj", "celebrant"]);
    for (const c of FEATURED_CATEGORIES) expect(LAUNCH_CATEGORIES).toContain(c);
  });

  it("include every vendor category except hidden ones", () => {
    expect(LAUNCH_CATEGORIES).toEqual(
      VENDOR_CATEGORIES.map((c) => c.value).filter((c) => c !== "venue")
    );
    expect(isLaunchCategory("venue")).toBe(false);
    expect(isVendorCategory("venue")).toBe(true);
  });

  it("are all known vendor categories with labels", () => {
    for (const c of LAUNCH_CATEGORIES) {
      expect(isVendorCategory(c)).toBe(true);
      expect(categoryLabel(c)).not.toBe(c);
    }
  });

  it("accept only launch values for new listings", () => {
    expect(isLaunchCategory("celebrant")).toBe(true);
    expect(isLaunchCategory("florist")).toBe(true);
    expect(isLaunchCategory("anything")).toBe(false);
    expect(isVendorCategory("anything")).toBe(false);
    expect(isVendorCategory("")).toBe(false);
  });

  it("pluralise for running text", () => {
    expect(categoryPlural("dj")).toBe("DJs");
    expect(categoryPlural("celebrant")).toBe("celebrants");
    expect(categoryPlural("venue")).toBe("venues");
    expect(categoryPlural("cakes_desserts")).toBe("cake and dessert makers");
  });

  it("list cake and dessert makers as a live category", () => {
    expect(isLaunchCategory("cakes_desserts")).toBe(true);
    expect(categoryLabel("cakes_desserts")).toBe("Cakes & Desserts");
  });

  it("list AV & lighting as a live category with readable wording", () => {
    expect(isLaunchCategory("av_lighting")).toBe(true);
    expect(categoryLabel("av_lighting")).toBe("AV & Lighting");
    expect(categoryPlural("av_lighting")).toBe("AV and lighting companies");
    expect(categoryPluralNoun("av_lighting")).toBe("AV and lighting companies");
    expect(categoryNoun("av_lighting")).toBe("AV & lighting");
    expect(categoryPath("av_lighting")).toBe("/sydney/av-lighting");
    expect(categoryTitle("av_lighting")).toBe("AV & Lighting Hire");
  });
});
