import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cleanInclusions, inclusionsFromText, MAX_INCLUSIONS, packageInterestLine } from "@/lib/package-inclusions";
import { listingDraftSchema } from "@/lib/vendor-journey/draft";
import { packageSchema } from "@/lib/package-schema";
import { PackageCompareList } from "@/components/package-compare-list";
import { InclusionsField } from "@/components/vendor-journey/inclusions-field";

// Vendor feedback (8 Dec 2026): packages must say what's included so
// customers can compare them. vendor_packages.inclusions already holds it.
describe("package inclusions", () => {
  it("reads one inclusion per line: trimmed, no blanks or repeats, within the database limits", () => {
    expect(inclusionsFromText("  5 hours coverage \n\n200 edited photos\r\nOnline gallery\nonline gallery\n")).toEqual([
      "5 hours coverage",
      "200 edited photos",
      "Online gallery",
    ]);
    expect(cleanInclusions(["x".repeat(200)])[0]).toHaveLength(120);
    expect(cleanInclusions(Array.from({ length: 30 }, (_, i) => `Item ${i}`))).toHaveLength(MAX_INCLUSIONS);
    // Whatever it returns, the package editor's schema (and the DB's 20 / 120 limits) accept.
    const many = cleanInclusions(Array.from({ length: 30 }, (_, i) => `${i} ${"y".repeat(150)}`));
    expect(packageSchema.shape.inclusions.safeParse(many).success).toBe(true);
  });

  it("keeps what the vendor typed in the listing builder when the draft is saved", () => {
    const draft = listingDraftSchema.parse({
      packages: [
        { name: "Wedding day", description: "", price: 2400, includedHours: 5, inclusions: ["5 hours coverage", " 200 edited photos ", "", "Online gallery"], approved: true },
      ],
    });
    expect(draft.packages[0].inclusions).toEqual(["5 hours coverage", "200 edited photos", "Online gallery"]);
  });

  it("the builder's field is editable, one per line, and says it's optional", () => {
    const html = renderToStaticMarkup(createElement(InclusionsField, { id: "pkg-0", value: ["5 hours coverage", "Online gallery"], onChange: () => {} }));
    expect(html).toMatch(/<textarea[^>]*id="pkg-0-incl"/);
    expect(html).toContain("5 hours coverage\nOnline gallery");
    expect(html).toMatch(/What&#x27;s included/);
    expect(html).toMatch(/one per line/i);
  });

  it("the quote form lists each package with its price and what's included", () => {
    const html = renderToStaticMarkup(
      createElement(PackageCompareList, {
        vendorName: "Harbourlight",
        packages: [
          { id: "p1", name: "Elopement", priceCents: 90000, includedHours: 2, inclusions: ["2 hours coverage", "Online gallery"] },
          { id: "p2", name: "Full day", priceCents: 320000, includedHours: 8, inclusions: [] },
        ],
        details: packageInterestLine("Full day"),
        onAsk: () => {},
      })
    );
    expect(html).toContain("Elopement");
    expect(html).toContain("$900");
    expect(html).toContain("2 hours coverage");
    expect(html).toContain("Online gallery");
    expect(html).toContain("$3,200");
    expect(html).toMatch(/8 hrs included/);
    // The one already asked about shows as chosen; the other can be asked about.
    expect(html).toMatch(/aria-pressed="true"[^>]*>Asking about Full day \(tap to undo\)</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Ask about Elopement</);
    expect(renderToStaticMarkup(createElement(PackageCompareList, { vendorName: "X", packages: [], details: "", onAsk: () => {} }))).toBe("");
  });

  it("asking about a package is a sentence in the existing free-text details, never a new field", () => {
    expect(packageInterestLine("Full day")).toBe("I'm interested in your Full day package.");
  });
});
