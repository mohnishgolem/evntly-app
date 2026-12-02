import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EMPTY_DRAFT, parseDraft, parsePreparedPackages, serviceAreasFor } from "@/lib/vendor-journey/draft";

// Phase 4a (approved 2 Dec 2026): fully assisted onboarding. Prepared service
// areas, an ABN candidate and package names/inclusions WITHOUT prices; the
// owner confirms each one.
const read = (p: string) => readFileSync(path.resolve(import.meta.dirname, "../..", p), "utf8");

describe("prepared fields on the draft", () => {
  it("leaves older drafts unchanged", () => {
    const d = parseDraft({ ...EMPTY_DRAFT, businessName: "Lumen", city: "Parramatta" });
    expect(d.serviceAreas).toBeUndefined();
    expect(d.abnCandidate).toBeUndefined();
    expect(d.preparedPackages).toBeUndefined();
    expect(serviceAreasFor(d)).toEqual(["Parramatta"]);
  });

  it("keeps up to 12 distinct service areas and uses them for the listing", () => {
    const d = parseDraft({ ...EMPTY_DRAFT, city: "Parramatta", serviceAreas: ["Parramatta", " Penrith ", "Parramatta", "x", ...Array.from({ length: 20 }, (_, i) => `Area ${i}`)] });
    expect(d.serviceAreas?.slice(0, 2)).toEqual(["Parramatta", "Penrith"]);
    expect(d.serviceAreas).toHaveLength(12);
    expect(serviceAreasFor(d)[0]).toBe("Parramatta");
  });

  it("keeps an ABN candidate only when its checksum is valid, and never invents one", () => {
    expect(parseDraft({ abnCandidate: { abn: "51 824 753 556", entityName: "LUMEN PTY LTD", foundAt: "ABN Lookup" } }).abnCandidate).toEqual({
      abn: "51824753556",
      entityName: "LUMEN PTY LTD",
      foundAt: "ABN Lookup",
    });
    expect(parseDraft({ abnCandidate: { abn: "51 824 753 557", entityName: "x", foundAt: "" } }).abnCandidate).toBeUndefined();
    expect(parseDraft({ abnCandidate: { abn: "123", entityName: "", foundAt: "" } }).abnCandidate).toBeUndefined();
  });

  it("prepared packages can never carry a price", () => {
    const d = parseDraft({
      preparedPackages: [
        { name: "Wedding day", description: "Getting ready to the first dance", includedHours: 8, inclusions: ["Online gallery", "From $2,000"], price: 2000 },
        { name: "Elopement from $900", description: "", includedHours: 2, inclusions: [] },
        { name: "Portraits", description: "$350 per hour", includedHours: 1, inclusions: ["20 edited photos"] },
      ],
    });
    expect(d.preparedPackages?.map((p) => p.name)).toEqual(["Wedding day", "Portraits"]);
    expect(JSON.stringify(d.preparedPackages)).not.toMatch(/\$|price|2000|350/i);
    expect(d.preparedPackages?.[0].inclusions).toEqual(["Online gallery"]);
    expect(d.preparedPackages?.[1].description).toBe("");
  });

  it("parses the admin's one-per-line package text and refuses lines with prices", () => {
    expect(parsePreparedPackages("Wedding day: 8 hours, online gallery\nEngagement shoot: 1 hour\nFull day $2500\nPer hour 200 per hour\n")).toEqual([
      { name: "Wedding day", description: "", includedHours: null, inclusions: ["8 hours", "online gallery"] },
      { name: "Engagement shoot", description: "", includedHours: null, inclusions: ["1 hour"] },
    ]);
  });
});

describe("where the owner sees them", () => {
  it("service areas come from the prepared list when the listing is saved", () => {
    expect(read("src/lib/actions/vendor-journey.ts")).toContain("locationsServiced: serviceAreasFor(draft)");
  });

  it("the ABN is filled in for them to check; only their own Save makes it their ABN", () => {
    const card = read("src/components/vendor-journey/abn-card.tsx");
    expect(card).toContain('useState(candidate?.abn ?? "")');
    expect(card).toContain("Check it&apos;s yours, then press");
    expect(card).toContain("saveListingAbn(providerId"); // the vendor's own action, unchanged
    expect(read("src/app/vendor-dashboard/finish/page.tsx")).toContain("candidate={prepared?.abnCandidate ?? null}");
  });

  it("prepared packages are offered first as starting points, and the owner adds every price", () => {
    const ui = read("src/components/vendor-pricing.tsx");
    expect(ui).toContain("We've prepared these from your page. Open one, check it and add your price:");
    expect(ui).toContain("yours.length ? yours : packageTemplatesFor(category)");
    expect(read("src/app/vendor-dashboard/finish/page.tsx")).toContain("prepared={prepared?.preparedPackages ?? []}");
  });

  it("the prepared draft is read only for the vendor's own listing id", () => {
    const page = read("src/app/vendor-dashboard/finish/page.tsx");
    expect(page).toContain("const prepared = await preparedDraftForProvider(listing.id);");
    const server = read("src/lib/vendor-journey/server.ts");
    expect(server).toContain('.eq("origin", "assisted")');
  });
});

describe("finish checklist with a prepared ABN", () => {
  it("asks them to confirm the ABN we found, not add one", async () => {
    const { completionSteps } = await import("@/lib/listing-completion");
    const step = (abnPrepared?: boolean) => completionSteps({ photos: 0, packages: 0, status: "draft", hasAbn: false, abnPrepared })[0];
    expect(step(true)).toMatchObject({ label: "Confirm your ABN", done: false });
    expect(step(true).detail).toMatch(/Check it's yours/);
    expect(step()).toMatchObject({ label: "Add your ABN", detail: expect.stringMatching(/Applying is free/) });
    expect(completionSteps({ photos: 0, packages: 0, status: "draft", hasAbn: true, abnPrepared: true })[0]).toMatchObject({ label: "Business details", done: true });
  });
});
