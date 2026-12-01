import { describe, expect, it } from "vitest";
import { CREATE_LISTING_LABEL, LIST_BUSINESS_PATH, START_PLANNING_PATH, listBusinessHref } from "@/lib/entry-points";
import { campaignFromParams } from "@/lib/founding/sources";

describe("public entry points", () => {
  it("vendor CTAs go to the listing builder landing with a valid campaign tag", () => {
    for (const where of ["home_header", "home_hero", "home_section", "home_empty", "nav_drawer", "header"] as const) {
      const href = listBusinessHref(where);
      const url = new URL(href, "https://evntly.invalid");
      expect(url.pathname).toBe(LIST_BUSINESS_PATH);
      // /become-a-vendor keeps it as the campaign (SourceCookie) only if it passes the tag check.
      expect(campaignFromParams(Object.fromEntries(url.searchParams))).toBe(where);
    }
  });

  it("the general vendor CTA says Create, not Claim", () => {
    expect(CREATE_LISTING_LABEL).toBe("Create my free listing");
    expect(CREATE_LISTING_LABEL.toLowerCase()).not.toContain("claim");
  });

  it("planning starts at /plan", () => {
    expect(START_PLANNING_PATH).toBe("/plan");
  });
});
