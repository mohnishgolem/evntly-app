import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The wizard's server actions and analytics aren't under test here.
vi.mock("@/lib/actions/vendor-signup", () => ({ submitVendorListing: vi.fn() }));
vi.mock("@/lib/actions/places", () => ({ suggestSuburbs: vi.fn(async () => []) }));
vi.mock("@/lib/track-client", () => ({ trackFunnelEvent: vi.fn() }));

const { WizardForm } = await import("@/components/vendor-signup-wizard");

const VALID_ABN = "51 824 753 556";
const complete = {
  businessName: "Bondi Beats",
  bio: "",
  serviceType: "dj",
  pricingModel: "hourly",
  hourlyRate: 150,
  basePrice: 0,
  city: "Bondi NSW 2026",
  locationsServiced: [],
  eventTypes: ["Wedding"],
  phone: "",
  abn: VALID_ABN,
  gstRegistered: false,
};

function render(step: number, draft: Partial<typeof complete> = {}) {
  return renderToStaticMarkup(
    createElement(WizardForm, { saved: { draft: { ...complete, ...draft }, step }, persist: false })
  );
}

/** The live region under the buttons, and its text. */
function hintRegion(html: string) {
  const m = html.match(/<p[^>]*id="wizard-step-hint"[^>]*>(.*?)<\/p>/);
  expect(m, "hint live region is always rendered").not.toBeNull();
  expect(m![0]).toContain('aria-live="polite"');
  return m![1].replace(/<[^>]+>/g, "");
}

/** The primary action button (Continue, or Save on the last step). */
function primaryButton(html: string) {
  const buttons = html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
  const b = buttons.find((x) => /Continue|Save and add photos/.test(x));
  expect(b).toBeDefined();
  return b!;
}

describe("VendorSignupWizard: incomplete steps say what's missing", () => {
  const cases: [string, number, Partial<typeof complete>, string][] = [
    ["Business", 0, { businessName: "" }, "Add your business name to continue."],
    ["Services", 1, { serviceType: "", eventTypes: [] }, "Choose what you offer and at least one event type to continue."],
    ["Services (events only)", 1, { eventTypes: [] }, "Choose at least one event type to continue."],
    ["Pricing", 2, { hourlyRate: 0 }, "Enter your hourly rate, or choose another way to price."],
    ["Locations", 3, { city: "" }, "Add your base suburb to continue."],
    // ABN isn't restored from a saved draft in real use, and agreement starts unticked.
    ["Agreement", 4, { abn: "" }, "Enter a valid ABN and tick the agreement to submit."],
  ];

  for (const [name, step, draft, message] of cases) {
    it(`${name}: shows the hint and keeps the button tappable`, () => {
      const html = render(step, draft);
      expect(hintRegion(html)).toBe(message);
      const button = primaryButton(html);
      expect(button).not.toMatch(/\sdisabled(=|\s|>)/);
      expect(button).toContain('aria-describedby="wizard-step-hint"');
    });
  }

  it("Agreement with a valid ABN still asks for the tick", () => {
    expect(hintRegion(render(4))).toBe("Tick the agreement to submit.");
  });
});

describe("VendorSignupWizard: complete steps show no hint", () => {
  for (const step of [0, 1, 2, 3]) {
    it(`step ${step + 1}: empty hint, Continue enabled`, () => {
      const html = render(step);
      expect(hintRegion(html)).toBe("");
      expect(primaryButton(html)).toContain("Continue");
      expect(primaryButton(html)).not.toMatch(/\sdisabled(=|\s|>)/);
    });
  }

  it("does not mark fields invalid before the vendor has tried to continue", () => {
    expect(render(0, { businessName: "" })).not.toMatch(/id="businessName"[^>]*aria-invalid="true"/);
  });

  it("labels the Services groups so the hint can point at them", () => {
    const html = render(1, { serviceType: "", eventTypes: [] });
    expect(html).toMatch(/id="signup-category"[^>]*role="group"|role="group"[^>]*id="signup-category"/);
    expect(html).toMatch(/id="signup-event-types"/);
  });
});
