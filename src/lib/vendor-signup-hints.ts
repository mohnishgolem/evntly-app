// Why the listing wizard can't move on yet, in words a vendor can act on, and
// which field to send them to. Mirrors the wizard's step rules exactly; the
// rules themselves live here so the button and the message can't disagree.

import { isValidAbn } from "@/lib/abn";
import { pricingColumns, type PricingDraft } from "@/lib/pricing-model";

export type VendorSignupHintDraft = PricingDraft & {
  businessName: string;
  serviceType: string;
  eventTypes: string[];
  city: string;
  abn?: string;
};

export type VendorSignupHint = {
  message: string;
  /** DOM id of the field (or group) to highlight and focus. */
  fieldId: string;
};

/** Ids the wizard gives its fields, so the hint can point at them. */
export const HINT_FIELD_IDS = {
  businessName: "businessName",
  category: "signup-category",
  eventTypes: "signup-event-types",
  // PricingFields builds this from idPrefix="signup".
  price: "signup-price",
  city: "city",
  abn: "abn",
  agreement: "vendor-agreement",
} as const;

/** Null when the step is complete; otherwise what's missing and where. */
export function vendorSignupStepHint(
  step: number,
  draft: VendorSignupHintDraft,
  agreed: boolean
): VendorSignupHint | null {
  switch (step) {
    case 0:
      return draft.businessName
        ? null
        : { message: "Add your business name to continue.", fieldId: HINT_FIELD_IDS.businessName };
    case 1: {
      const noCategory = !draft.serviceType;
      const noEvents = draft.eventTypes.length === 0;
      if (noCategory && noEvents) {
        return {
          message: "Choose what you offer and at least one event type to continue.",
          fieldId: HINT_FIELD_IDS.category,
        };
      }
      if (noCategory) return { message: "Choose what you offer to continue.", fieldId: HINT_FIELD_IDS.category };
      if (noEvents) {
        return { message: "Choose at least one event type to continue.", fieldId: HINT_FIELD_IDS.eventTypes };
      }
      return null;
    }
    case 2: {
      const result = pricingColumns(draft);
      return "error" in result ? { message: result.error, fieldId: HINT_FIELD_IDS.price } : null;
    }
    case 3:
      return draft.city ? null : { message: "Add your base suburb to continue.", fieldId: HINT_FIELD_IDS.city };
    case 4: {
      const abnOk = isValidAbn(draft.abn);
      if (!abnOk && !agreed) {
        return { message: "Enter a valid ABN and tick the agreement to submit.", fieldId: HINT_FIELD_IDS.abn };
      }
      if (!abnOk) return { message: "Enter a valid ABN to submit.", fieldId: HINT_FIELD_IDS.abn };
      if (!agreed) return { message: "Tick the agreement to submit.", fieldId: HINT_FIELD_IDS.agreement };
      return null;
    }
    default:
      return null;
  }
}
