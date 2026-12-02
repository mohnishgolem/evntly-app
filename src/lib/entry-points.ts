// The two journeys on the public site, in one place so every button agrees
// on where it goes and how it's credited.
//
// Customers plan an event (/plan, no account needed to start). Event
// businesses create a listing (/become-a-vendor: the builder, no account
// needed to start). "Create my free listing" is the general vendor CTA;
// "Claim" is kept for listings we have genuinely prepared for one business
// (/become-a-vendor/claim/<token>), never for a general button.
//
// Vendor buttons carry ?utm_content=<where>, which /become-a-vendor stores as
// the campaign tag (SourceCookie) so a sign-up is credited to the button that
// started it, and each click also records a `vendor_cta` funnel event with
// the same <where> (VendorCta).

export const START_PLANNING_PATH = "/plan";
export const LIST_BUSINESS_PATH = "/become-a-vendor";

export const LIST_BUSINESS_LABEL = "List your business";
export const CREATE_LISTING_LABEL = "Create my free listing";
export const START_PLANNING_LABEL = "Start planning";

/** Where on the site a vendor CTA sits. Lowercase campaign tags (see isCampaignTag). */
export type VendorCtaPlacement =
  | "home_header"
  | "home_hero"
  | "home_section"
  | "home_empty"
  | "nav_drawer"
  | "header"
  | "profile";

export function listBusinessHref(where: VendorCtaPlacement): string {
  return `${LIST_BUSINESS_PATH}?utm_content=${where}`;
}
