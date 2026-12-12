// "How much does a photographer cost in Sydney?" pages, built only from the
// public prices vendors show on their own Evntly listings (listing price and
// active packages). No outside figures, estimates or invented averages: if a
// category doesn't have enough priced listings, it has no guide.

import { LAUNCH_CITY, type VendorCategory } from "@/lib/config";
import { formatAudDollars } from "@/lib/payments/money";
import { pricingModelOf, type PricedListing } from "@/lib/pricing-model";
import { categoryPath, categoryPages } from "@/lib/seo";

/** A guide needs at least this many listings with a public price. */
export const PRICE_GUIDE_MIN_VENDORS = 4;

/**
 * Packages below this are add-ons (an extra hour, a print, a backdrop
 * piece), not what an event costs, so they don't set a starting price.
 */
export const MIN_PACKAGE_DOLLARS = 50;

export type GuidePackage = { provider_id: string; price_cents: number; included_hours: number | null };

export type GuideListing = PricedListing & {
  id: string;
  name: string;
  service_type: string;
  is_demo: boolean | null;
  min_booking_hours?: number | null;
};

export type GuideRow = {
  id: string;
  name: string;
  /** Lowest price this vendor shows, in dollars. */
  startingPrice: number;
  hourlyRate: number | null;
  packageCount: number;
  /** Lowest and highest package, dollars; null without packages. */
  packageRange: [number, number] | null;
};

export type PriceGuide = {
  category: VendorCategory;
  rows: GuideRow[];
  /** Listings in the category with no public price ("quote on request"). */
  quoteOnlyCount: number;
  starting: { min: number; median: number; max: number };
  hourly: { min: number; max: number; count: number } | null;
  packages: { min: number; median: number; max: number; count: number } | null;
};

function positive(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Every public price figure on a listing (dollars), packages excluded. */
function listingFigures(v: GuideListing): { figures: number[]; hourly: number | null } {
  const model = pricingModelOf(v);
  if (model === "hourly") {
    const rate = positive(v.hourly_rate);
    if (rate == null) return { figures: [], hourly: null };
    // An hourly vendor's cheapest booking is the rate times their minimum.
    const hours = Math.max(positive(v.min_booking_hours) ?? 1, 1);
    return { figures: [rate * hours], hourly: rate };
  }
  if (model === "fixed" || model === "from") {
    const base = positive(v.base_price);
    return { figures: base == null ? [] : [base], hourly: null };
  }
  // Quote-priced: only what the vendor chose to make public.
  if (v.price_display === "from") {
    const from = positive(v.price_from);
    return { figures: from == null ? [] : [from], hourly: null };
  }
  if (v.price_display === "range") {
    const lo = positive(v.public_range_min);
    const hi = positive(v.public_range_max);
    return { figures: lo != null && hi != null && lo <= hi ? [lo] : [], hourly: null };
  }
  return { figures: [], hourly: null };
}

/** One row per real listing that shows a price, cheapest first. */
export function guideRows(listings: GuideListing[], packages: GuidePackage[]): GuideRow[] {
  const byProvider = new Map<string, number[]>();
  for (const p of packages) {
    const dollars = p.price_cents / 100;
    if (!(dollars >= MIN_PACKAGE_DOLLARS)) continue;
    byProvider.set(p.provider_id, [...(byProvider.get(p.provider_id) ?? []), dollars]);
  }

  const rows: GuideRow[] = [];
  for (const v of listings) {
    if (v.is_demo) continue;
    const { figures, hourly } = listingFigures(v);
    const pkgs = (byProvider.get(v.id) ?? []).sort((a, b) => a - b);
    const all = [...figures, ...pkgs];
    if (all.length === 0) continue;
    rows.push({
      id: v.id,
      name: v.name,
      startingPrice: Math.min(...all),
      hourlyRate: hourly,
      packageCount: pkgs.length,
      packageRange: pkgs.length ? [pkgs[0], pkgs[pkgs.length - 1]] : null,
    });
  }
  return rows.sort((a, b) => a.startingPrice - b.startingPrice || a.name.localeCompare(b.name));
}

/** The guide for one category, or null when too few listings show a price. */
export function buildPriceGuide(
  category: VendorCategory,
  listings: GuideListing[],
  packages: GuidePackage[]
): PriceGuide | null {
  const inCategory = listings.filter((l) => l.service_type === category && !l.is_demo);
  const ids = new Set(inCategory.map((l) => l.id));
  const rows = guideRows(inCategory, packages.filter((p) => ids.has(p.provider_id)));
  if (rows.length < PRICE_GUIDE_MIN_VENDORS) return null;

  const starts = rows.map((r) => r.startingPrice);
  const rates = rows.map((r) => r.hourlyRate).filter((r): r is number => r != null);
  const pkgPrices = packages
    .filter((p) => ids.has(p.provider_id) && p.price_cents / 100 >= MIN_PACKAGE_DOLLARS)
    .map((p) => p.price_cents / 100);

  return {
    category,
    rows,
    quoteOnlyCount: inCategory.length - rows.length,
    starting: { min: Math.min(...starts), median: median(starts), max: Math.max(...starts) },
    hourly: rates.length ? { min: Math.min(...rates), max: Math.max(...rates), count: rates.length } : null,
    packages: pkgPrices.length
      ? { min: Math.min(...pkgPrices), median: median(pkgPrices), max: Math.max(...pkgPrices), count: pkgPrices.length }
      : null,
  };
}

/** Categories that have a guide, given every real listing and package. */
export function priceGuideCategories(listings: GuideListing[], packages: GuidePackage[]): VendorCategory[] {
  return categoryPages()
    .map((p) => p.category)
    .filter((c) => buildPriceGuide(c, listings, packages) != null);
}

// "How much does a ___ cost": singular, as people search it.
const SINGULAR: Record<VendorCategory, string> = {
  photographer: "photographer",
  decorator: "event decorator",
  dj: "DJ",
  celebrant: "celebrant",
  venue: "venue",
  florist: "florist",
  caterer: "caterer",
  cakes_desserts: "custom cake",
  videographer: "videographer",
  mc: "MC",
  makeup_artist: "makeup artist",
  event_planner: "event planner",
  av_lighting: "AV and lighting hire",
};

export function priceGuidePath(category: VendorCategory) {
  return `${categoryPath(category)}/prices`;
}

export function priceGuideHeading(category: VendorCategory) {
  const noun = SINGULAR[category];
  // "an MC" is said "an em-see".
  const article = /^([aeiou]|MC\b)/i.test(noun) ? "an" : "a";
  return `How much does ${article} ${noun} cost in ${LAUNCH_CITY}?`;
}

export function priceGuideTitle(category: VendorCategory) {
  const noun = SINGULAR[category];
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} Prices in ${LAUNCH_CITY}`;
}

const dollars = (n: number) => formatAudDollars(n);

/** The one-paragraph answer, used as the page's lead and meta description. */
export function priceGuideSummary(g: PriceGuide, pluralLower: string) {
  const n = g.rows.length;
  let text =
    `Across ${n} ${LAUNCH_CITY} ${pluralLower} listed on Evntly, starting prices run from ${dollars(g.starting.min)} ` +
    `to ${dollars(g.starting.max)}, and the middle starting price is ${dollars(g.starting.median)}.`;
  if (g.hourly && g.hourly.count >= 2) {
    text += ` Hourly rates range from ${dollars(g.hourly.min)} to ${dollars(g.hourly.max)} an hour.`;
  }
  return text;
}

// What moves the price, per category. General advice only, no figures.
const PRICE_FACTORS: Partial<Record<VendorCategory, string[]>> = {
  photographer: [
    "Hours of coverage: most packages are priced by how long the photographer stays.",
    "How many edited photos you get, and how soon they're delivered.",
    "A second shooter, albums or prints, which are usually extras.",
    "Travel outside the photographer's usual area, and late finishes.",
  ],
  videographer: [
    "Hours of filming, and whether one or two camera operators attend.",
    "The edit: a short highlight film costs less than a full-length video.",
    "Extras such as drone footage, same-day edits or raw footage.",
    "Travel outside the videographer's usual area.",
  ],
  dj: [
    "How many hours the DJ plays, including any ceremony or cocktail sets.",
    "Equipment: speakers, microphones, lighting and dance-floor effects.",
    "Whether the DJ also MCs the night.",
    "Set-up time, venue access and travel outside their usual area.",
  ],
  decorator: [
    "The size of the setup: a backdrop, table styling or a full room.",
    "Florals, balloons and custom signage, which add to the base price.",
    "Set-up and pack-down times, especially late at night.",
    "Venue access and travel outside the decorator's usual area.",
  ],
  mc: [
    "How long the MC runs the event, and whether they help plan the run sheet.",
    "Languages: bilingual hosting is often priced differently.",
    "Rehearsals or meetings before the day.",
    "Travel outside the MC's usual area.",
  ],
  makeup_artist: [
    "How many people need makeup, and whether hair is included.",
    "A trial before the day.",
    "Early starts and on-location travel.",
    "Touch-up time during the event.",
  ],
};

const DEFAULT_FACTORS = [
  "How long the vendor is needed on the day.",
  "What's included, and which extras cost more.",
  "Your date: weekends and peak season book out first.",
  "Travel outside the vendor's usual area.",
];

export function priceFactors(category: VendorCategory) {
  return PRICE_FACTORS[category] ?? DEFAULT_FACTORS;
}
