import { describe, expect, it } from "vitest";
import { DEFAULT_RUN_CONFIG, runDiscovery } from "@/lib/acquisition/discovery/engine";
import { DuplicateIndex } from "@/lib/acquisition/discovery/match";
import { candidateFromQueue, packEmail, parseRecoveryPack } from "@/lib/acquisition/discovery/recovery";

// Fictional vendor. 51 824 753 556 is a published test-valid ABN.
const HEADER =
  "order,section,business,prospect_id,permission_class,evidence,channel,path,category_id,suburb,events,instagram_website,owner_words,about,service_areas,abn,abn_name,abn_source,packages,sources,message_1,message_2";
const row = (o: Partial<Record<string, string>>) =>
  [
    "1",
    "1. Closest to live",
    o.business ?? "Lumen Lens (Ari Example)",
    o.prospect_id ?? "44444444-4444-4444-8444-444444444444",
    "A1",
    `"IG 2 Dec: ""yes please prepare it"""`,
    "IG",
    "",
    "photographer",
    "Parramatta",
    `"Wedding, Birthday"`,
    "@lumen.lens.example",
    "",
    o.about ?? `"Relaxed wedding and birthday photography around Western Sydney, with natural photos of families and friends."`,
    o.service_areas ?? `"Parramatta; Penrith; Hills District"`,
    o.abn ?? "51 824 753 556",
    o.abn_name ?? "LUMEN LENS PTY LTD",
    o.abn_source ?? "ABN Lookup",
    o.packages ?? `"Wedding day: 8 hours, online gallery | Birthday party: 2 hours, 50 edited photos | Mini shoot from $250"`,
    o.sources ?? `"https://www.instagram.com/lumen.lens.example/; http://insecure.example; https://abr.business.gov.au/ABN/View?abn=51824753556"`,
    "Great! I've prepared your Evntly profile: [CLAIM LINK]",
    "Tap Claim and check the details.",
  ].join(",");

describe("research columns in the recovery pack (Phase 4c)", () => {
  it("keeps sourced facts and refuses prices, bad ABNs and non-https sources", () => {
    const { rows, errors } = parseRecoveryPack([HEADER, row({})].join("\n"));
    const r = rows[0].research!;
    expect(r.about).toMatch(/^Relaxed wedding/);
    expect(r.serviceAreas).toEqual(["Parramatta", "Penrith", "Hills District"]);
    expect(r.abn).toEqual({ abn: "51824753556", entityName: "LUMEN LENS PTY LTD", foundAt: "ABN Lookup" });
    expect(r.packages.map((p) => p.name)).toEqual(["Wedding day", "Birthday party"]);
    expect(r.packages[0].inclusions).toEqual(["8 hours", "online gallery"]);
    expect(JSON.stringify(r.packages)).not.toMatch(/\$|250/);
    expect(r.sources).toEqual(["https://www.instagram.com/lumen.lens.example/", "https://abr.business.gov.au/ABN/View?abn=51824753556"]);
    expect(errors).toEqual([expect.stringMatching(/package with a price/)]);
  });

  it("leaves out an invalid ABN and a priced description, and flags research with no source", () => {
    const { rows, errors } = parseRecoveryPack([HEADER, row({ abn: "12 345 678 901", about: `"Weddings from $1500, Western Sydney."`, sources: "" })].join("\n"));
    const r = rows[0].research!;
    expect(r.abn).toBeNull();
    expect(r.about).toBeNull();
    expect(r.serviceAreas).toHaveLength(3);
    expect(errors.join(" ")).toMatch(/isn't a valid ABN/);
    expect(errors.join(" ")).toMatch(/description mentions a price/);
    expect(errors.join(" ")).toMatch(/without a source URL/);
  });

  it("records an email the owner sent us as owner-provided", () => {
    expect(packEmail("live email-matched draft: Ari@Lumen.example (owner gave it)")).toEqual({ email: "ari@lumen.example", source: "owner_provided" });
    expect(packEmail("live email-matched draft: info@lumen.example")).toEqual({ email: "info@lumen.example", source: "published" });
  });

  it("has no research when the columns are empty (older packs)", () => {
    const { rows } = parseRecoveryPack([HEADER, row({ about: "", service_areas: "", abn: "", packages: "", sources: "" })].join("\n"));
    expect(rows[0].research).toBeNull();
  });

  it("turns an Instagram-only vendor's research into a reviewable preview with sources and no prices", async () => {
    const { rows } = parseRecoveryPack([HEADER, row({})].join("\n"));
    const c = candidateFromQueue({ ...rows[0], id: "q1" })!;
    let llmCalls = 0;
    const res = await runDiscovery([c], { ...DEFAULT_RUN_CONFIG, sources: ["recovery_queue"], fetchWebsites: false }, {
      fetcher: { get: async () => ({ ok: false as const, url: "", reason: "http" as const, fetchedAt: "" }) },
      findDuplicates: (x) => new DuplicateIndex([]).find(x),
      llmWriter: { model: "test", maxCostCents: 1, write: async () => ((llmCalls += 1), null) },
    });
    const p = res.previews[0];
    expect(llmCalls).toBe(0);
    expect(p.writer).toBe("research");
    expect(p.data.bio).toMatch(/^Relaxed wedding/);
    expect(p.data.serviceAreas).toEqual(expect.arrayContaining(["Parramatta", "Penrith", "Hills District"]));
    expect(p.data.abnCandidate).toEqual({ abn: "51824753556", entityName: "LUMEN LENS PTY LTD", foundAt: "ABN Lookup" });
    expect(p.data.preparedPackages?.map((x) => x.name)).toEqual(["Wedding day", "Birthday party"]);
    expect(JSON.stringify(p.data)).not.toMatch(/\$\s*\d/);
    const notes = p.evidence.filter((e) => e.method === "research_notes");
    expect(notes.map((e) => e.field)).toEqual(expect.arrayContaining(["bio", "serviceArea", "abn", "package"]));
    expect(notes.every((e) => e.source_url?.startsWith("https://"))).toBe(true);
    // Permission is proposed from their words, never granted by the import.
    expect(p.proposedPermission).toMatch(/yes please prepare it/);
  });
});
