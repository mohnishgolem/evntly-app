import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VENDOR_CATEGORIES } from "@/lib/config";
import { addInclusionLine, inclusionSuggestionsFor, packagesWithoutInclusions } from "@/lib/package-inclusions";
import { packageTemplatesFor } from "@/lib/package-templates";
import { profileChecklist } from "@/lib/profile-completeness";
import { InclusionSuggestions } from "@/components/vendor-journey/inclusion-suggestions";

// Packages improvement 1 (Sai, 8 Dec 2026): nudge vendors to say what's
// included, with one-tap suggestions for their category.
describe("inclusion suggestions", () => {
  it("has suggestions for every category, never a price or a number to get wrong", () => {
    for (const c of VENDOR_CATEGORIES) {
      const s = inclusionSuggestionsFor(c.value);
      expect(s.length, c.value).toBeGreaterThanOrEqual(3);
      expect(s.length, c.value).toBeLessThanOrEqual(10);
      expect(new Set(s.map((x) => x.toLowerCase())).size, c.value).toBe(s.length);
      for (const item of s) {
        expect(item, `${c.value}: ${item}`).not.toMatch(/\$|\d/);
        // QA (ACL s18/s29): no paid extras, travel or accessibility claims a tap would make "included".
        expect(item, `${c.value}: ${item}`).not.toMatch(/\bsecond\b|album|drone|raw footage|lashes|\bhair\b|\bhire\b|travel|accessib|uplighting|projector|serving staff|tasting|rehearsal/i);
      }
      // The starter packages' own inclusions are offered too.
      for (const t of packageTemplatesFor(c.value)) for (const inc of t.inclusions) expect(s).toContain(inc);
    }
    expect(inclusionSuggestionsFor(null)).toEqual([]);
    expect(inclusionSuggestionsFor("__proto__")).toEqual([]);
  });

  it("a tap adds the suggestion as a new line, once", () => {
    expect(addInclusionLine("", "Online gallery")).toBe("Online gallery");
    expect(addInclusionLine("5 hours coverage", "Online gallery")).toBe("5 hours coverage\nOnline gallery");
    expect(addInclusionLine("5 hours coverage\n", "Online gallery")).toBe("5 hours coverage\nOnline gallery");
    expect(addInclusionLine("online gallery", "Online gallery")).toBe("online gallery");
  });

  it("the chips hide what's already listed", () => {
    const html = renderToStaticMarkup(
      createElement(InclusionSuggestions, { category: "photographer", current: ["Online gallery to download and share"], onAdd: () => {} })
    );
    expect(html).toContain("Edited high-resolution photos");
    expect(html).not.toContain("Online gallery to download and share");
    expect(html).toMatch(/role="group" aria-labelledby="[^"]+"/);
    expect(html).toContain("tap only what this price includes");
    expect(html).toContain('aria-label="Add &quot;Edited high-resolution photos&quot;"');
    // Full list (20): nothing more can be added, so no chips.
    const full = Array.from({ length: 20 }, (_, i) => `Item ${i}`);
    expect(renderToStaticMarkup(createElement(InclusionSuggestions, { category: "photographer", current: full, onAdd: () => {} }))).toBe("");
    expect(renderToStaticMarkup(createElement(InclusionSuggestions, { category: null, current: [], onAdd: () => {} }))).toBe("");
  });
});

describe("the dashboard nudge", () => {
  const base = { id: "sp-1", bio: "x".repeat(80), abn: null, locations_serviced: ["Parramatta"], event_types: ["wedding"], photoCount: 3, packageCount: 2 };

  it("counts only shown packages with nothing listed", () => {
    expect(packagesWithoutInclusions([{ active: true, inclusions: [] }, { active: true, inclusions: ["Online gallery"] }, { active: false, inclusions: [] }])).toBe(1);
    expect(packagesWithoutInclusions([])).toBe(0);
  });

  it("asks for what's included only when a package lacks it", () => {
    const item = (n?: number) => profileChecklist({ ...base, packagesWithoutInclusions: n }).find((i) => i.key === "inclusions");
    expect(item(1)).toMatchObject({ label: "Say what's included in each package", done: false, href: "/vendor-dashboard/pricing" });
    expect(item(0)).toMatchObject({ done: true });
    // Not known (admin views) or no packages yet: no extra item, percentages unchanged.
    expect(item(undefined)).toBeUndefined();
    expect(profileChecklist({ ...base, packageCount: 0, packagesWithoutInclusions: 0 }).find((i) => i.key === "inclusions")).toBeUndefined();
  });
});
