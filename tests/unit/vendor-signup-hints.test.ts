import { describe, expect, it } from "vitest";
import { vendorSignupStepHint, type VendorSignupHintDraft } from "@/lib/vendor-signup-hints";

const VALID_ABN = "51 824 753 556";

const complete: VendorSignupHintDraft = {
  businessName: "Bondi Beats",
  serviceType: "dj",
  eventTypes: ["Wedding"],
  pricingModel: "hourly",
  hourlyRate: 150,
  basePrice: 0,
  city: "Bondi NSW 2026",
  abn: VALID_ABN,
};

describe("vendorSignupStepHint", () => {
  it("returns no hint for every step once it is complete", () => {
    for (const step of [0, 1, 2, 3, 4]) {
      expect(vendorSignupStepHint(step, complete, true)).toBeNull();
    }
  });

  it("Business: asks for the business name and points at it", () => {
    expect(vendorSignupStepHint(0, { ...complete, businessName: "" }, false)).toEqual({
      message: "Add your business name to continue.",
      fieldId: "businessName",
    });
  });

  it("Services: names exactly what is missing", () => {
    expect(vendorSignupStepHint(1, { ...complete, serviceType: "", eventTypes: [] }, false)).toEqual({
      message: "Choose what you offer and at least one event type to continue.",
      fieldId: "signup-category",
    });
    expect(vendorSignupStepHint(1, { ...complete, serviceType: "" }, false)).toEqual({
      message: "Choose what you offer to continue.",
      fieldId: "signup-category",
    });
    expect(vendorSignupStepHint(1, { ...complete, eventTypes: [] }, false)).toEqual({
      message: "Choose at least one event type to continue.",
      fieldId: "signup-event-types",
    });
  });

  it("Pricing: uses the pricingColumns error text and the price input", () => {
    expect(vendorSignupStepHint(2, { ...complete, hourlyRate: 0 }, false)).toEqual({
      message: "Enter your hourly rate, or choose another way to price.",
      fieldId: "signup-price",
    });
    expect(vendorSignupStepHint(2, { ...complete, pricingModel: "fixed", basePrice: 0 }, false)).toEqual({
      message: "Enter a price, or choose Custom quote.",
      fieldId: "signup-price",
    });
    expect(vendorSignupStepHint(2, { ...complete, hourlyRate: 2_000_000 }, false)).toEqual({
      message: "That price looks too high. Check the amount.",
      fieldId: "signup-price",
    });
    expect(vendorSignupStepHint(2, { ...complete, pricingModel: "quote", hourlyRate: 0 }, false)).toBeNull();
  });

  it("Locations: asks for the base suburb", () => {
    expect(vendorSignupStepHint(3, { ...complete, city: "" }, false)).toEqual({
      message: "Add your base suburb to continue.",
      fieldId: "city",
    });
  });

  it("Agreement: covers ABN, agreement, or both", () => {
    expect(vendorSignupStepHint(4, { ...complete, abn: "" }, false)).toEqual({
      message: "Enter a valid ABN and tick the agreement to submit.",
      fieldId: "abn",
    });
    expect(vendorSignupStepHint(4, { ...complete, abn: "51 824 753 557" }, true)).toEqual({
      message: "Enter a valid ABN to submit.",
      fieldId: "abn",
    });
    expect(vendorSignupStepHint(4, complete, false)).toEqual({
      message: "Tick the agreement to submit.",
      fieldId: "vendor-agreement",
    });
  });

  it("treats a missing abn like an empty one", () => {
    expect(vendorSignupStepHint(4, { ...complete, abn: undefined }, true)?.fieldId).toBe("abn");
  });
});
