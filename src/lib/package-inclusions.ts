// What a package includes ("5 hours coverage", "200 edited photos", "Online
// gallery"): vendor_packages.inclusions, text[] of at most 20 items
// (20261024090000). Vendors type one per line; customers compare packages
// by it (vendor feedback, 8 Dec 2026).

import { isVendorCategory, type VendorCategory } from "@/lib/config";
import { packageTemplatesFor } from "@/lib/package-templates";

/** The database's limit (cardinality(inclusions) <= 20). */
export const MAX_INCLUSIONS = 20;
/** The package editor's per-item limit (package-schema.ts). */
export const INCLUSION_MAX_LENGTH = 120;

/** Trimmed, no blanks or repeats (ignoring case), within the limits above. */
export function cleanInclusions(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const item = raw.trim().slice(0, INCLUSION_MAX_LENGTH).trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length === MAX_INCLUSIONS) break;
  }
  return out;
}

/** A textarea's text, one inclusion per line. */
export function inclusionsFromText(text: string): string[] {
  return cleanInclusions(text.split(/\r?\n/));
}

/**
 * What the quote form adds to the customer's own free-text details when they
 * ask about a package: a sentence the vendor reads, never a new field.
 */
export function packageInterestLine(name: string) {
  return `I'm interested in your ${name.trim()} package.`;
}

// One-tap suggestions for "What's included", per category (8 Dec 2026). Same
// rules as the starter packages (package-templates.ts): no prices, no numbers
// a vendor would have to correct, and nothing stated as fact until the vendor
// taps it into their own package, where they can edit it.
const EXTRA_SUGGESTIONS: Record<VendorCategory, string[]> = {
  photographer: ["Pre-event planning call", "Travel within Sydney", "Second photographer", "Sneak-peek photos the next day", "Printed album"],
  videographer: ["Pre-event planning call", "Full ceremony and speeches edit", "Drone footage", "Travel within Sydney", "Raw footage on request"],
  dj: ["Dance-floor lighting", "Wireless microphones", "Ceremony music", "Setup and pack-down", "Travel within Sydney"],
  mc: ["Pre-event planning meeting", "Liaising with your venue and vendors", "Announcements and games", "Wireless microphone"],
  decorator: ["Setup and styling on the day", "Pack-down afterwards", "Table centrepieces", "Backdrop", "Delivery and collection"],
  florist: ["Bridal or feature bouquet", "Table arrangements", "Setup at your venue", "Delivery and collection", "Seasonal flowers chosen with you"],
  celebrant: ["Personalised ceremony script", "Rehearsal", "Lodging your marriage paperwork", "PA system for the ceremony"],
  caterer: ["Dietary options", "Serving staff", "Plates, cutlery and napkins", "Setup and clean-up", "Tasting before the event"],
  cakes_desserts: ["Tasting before the event", "Delivery and setup", "Cake stand hire", "Custom design and toppers", "Dietary options"],
  makeup_artist: ["Trial before the day", "Lashes", "Touch-up kit", "Travel to your location", "Hair styling"],
  av_lighting: ["Technician on the day", "Wireless microphones", "Projector and screen", "Delivery and setup", "Uplighting"],
  event_planner: ["Planning meetings", "Budget planning", "Vendor recommendations and bookings", "On-the-day coordination", "Timeline and running sheet"],
  venue: ["Tables and chairs", "In-house catering options", "Parking for guests", "Accessible access", "Event coordinator on the day"],
};

const MAX_SUGGESTIONS = 10;

/** The category's starter-package inclusions first, then common extras (deduped). */
export function inclusionSuggestionsFor(category: string | null | undefined): string[] {
  if (!category || !isVendorCategory(category)) return [];
  const fromTemplates = packageTemplatesFor(category).flatMap((t) => t.inclusions);
  return cleanInclusions([...fromTemplates, ...EXTRA_SUGGESTIONS[category]]).slice(0, MAX_SUGGESTIONS);
}

/** A tapped suggestion, as a new line of the "one per line" text (never twice). */
export function addInclusionLine(text: string, item: string): string {
  if (inclusionsFromText(text).some((i) => i.toLowerCase() === item.trim().toLowerCase())) return text;
  const kept = text.replace(/\s+$/, "");
  return kept ? `${kept}\n${item.trim()}` : item.trim();
}

/** Shown packages with nothing listed under "What's included". */
export function packagesWithoutInclusions(packages: readonly { active: boolean; inclusions: readonly string[] | null }[]): number {
  return packages.filter((p) => p.active && !(p.inclusions?.length)).length;
}
