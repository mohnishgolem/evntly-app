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

// One-tap suggestions for "What's included", per category (8 Dec 2026). A tap
// puts the line in the package, which tells customers it comes at that price,
// so (QA, ACL s18/s29): only things usually part of the service, no paid
// extras (second shooter, albums, hire items), no travel (the Pricing page
// sets travel fees), no accessibility claims, no prices or numbers. The
// vendor still taps each one deliberately and can edit it.
const EXTRA_SUGGESTIONS: Record<VendorCategory, string[]> = {
  photographer: ["Pre-event planning call", "Shot list planned with you", "Sneak-peek photos after the event"],
  videographer: ["Pre-event planning call", "Ceremony and speeches filmed", "Licensed music in your film"],
  dj: ["Music requests on the night", "Setup and pack-down", "Sound check before guests arrive"],
  mc: ["Pre-event planning meeting", "Liaising with your venue and vendors", "Announcements and introductions"],
  decorator: ["Setup and styling on the day", "Pack-down afterwards", "Delivery and collection"],
  florist: ["Flowers chosen with you", "Delivery to your venue", "Setup at your venue"],
  celebrant: ["Personalised ceremony script", "Lodging your marriage paperwork", "Meeting before the day"],
  caterer: ["Menu planned with you", "Setup and clean-up", "Dietary options on request"],
  cakes_desserts: ["Custom design chosen with you", "Delivery and setup", "Dietary options on request"],
  makeup_artist: ["Skin prep before makeup", "Look planned with you"],
  av_lighting: ["Technician on the day", "Delivery and setup", "Sound check before the event"],
  event_planner: ["Planning meetings", "Timeline and running sheet", "On-the-day coordination", "Vendor recommendations"],
  venue: ["Tables and chairs", "Cleaning after the event"],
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
