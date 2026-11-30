import { isVendorCategory } from "@/lib/config";
import type { Classification } from "./types";

// Category classification to Evntly's real category IDs (src/lib/config.ts).
// Keyword scores over the business's own words; the hint from a CSV or a
// prospect record counts once more. Ties break by PRIORITY: the categories
// Evntly most needs listings in come first (photographers already have 8
// live, so they rank last).

export const PRIORITY_CATEGORIES = [
  "celebrant",
  "florist",
  "makeup_artist",
  "cakes_desserts",
  "event_planner",
  "decorator",
  "venue",
  "caterer",
  "mc",
  "videographer",
  "dj",
  "photographer",
] as const;

const KEYWORDS: Record<string, RegExp[]> = {
  celebrant: [/\bcelebrants?\b/i, /\bcelebrancy\b/i, /\bmarriage celebrant\b/i, /\bwedding ceremon(y|ies)\b/i, /\bnaming ceremon/i, /\bvow renewals?\b/i],
  florist: [/\bflorists?\b/i, /\bflorals?\b/i, /\bflowers?\b/i, /\bbouquets?\b/i, /\bfloral (design|styling|installations?)\b/i],
  makeup_artist: [/\bmake-?up artists?\b/i, /\bmua\b/i, /\bbridal (make-?up|hair)\b/i, /\bmake-?up\b/i, /\bhair (and|&) make-?up\b/i, /\bhair styling\b/i],
  cakes_desserts: [/\bcakes?\b/i, /\bdessert(s| tables?)\b/i, /\bcupcakes?\b/i, /\bpatisserie\b/i, /\bcake (designer|maker|artist)\b/i, /\bmacarons?\b/i],
  event_planner: [/\bevent planners?\b/i, /\bwedding planners?\b/i, /\bevent planning\b/i, /\bevent co-?ordinat(or|ion)\b/i, /\bevent management\b/i],
  decorator: [/\bevent styl(ist|ing)\b/i, /\bdecorat(or|ors|ions?|ing)\b/i, /\bbackdrops?\b/i, /\bballoons?\b/i, /\bballoon garlands?\b/i, /\bprop hire\b/i, /\bstyling hire\b/i],
  venue: [/\bvenues?\b/i, /\bfunction (centre|room|venue)\b/i, /\breception (centre|venue)\b/i, /\bevent space\b/i],
  caterer: [/\bcater(er|ers|ing)\b/i, /\bgrazing (tables?|boxes)\b/i, /\bcanap[eé]s\b/i, /\bfood trucks?\b/i],
  mc: [/\bmc\b/i, /\bmaster of ceremonies\b/i, /\bemcee\b/i, /\bhost(ing)? services\b/i],
  videographer: [/\bvideograph(er|ers|y)\b/i, /\bfilmmak(er|ing)\b/i, /\bwedding films?\b/i, /\bcinematograph/i],
  dj: [/\bdjs?\b/i, /\bdisc jockey\b/i, /\bwedding dj\b/i, /\bsound (and|&) lighting\b/i],
  photographer: [/\bphotograph(er|ers|y)\b/i, /\bphoto ?shoots?\b/i, /\bheadshots?\b/i],
};

export function classify(texts: { text: string; weight: number }[], hint?: string | null): Classification {
  const scores = new Map<string, number>();
  const matched = new Set<string>();
  for (const { text, weight } of texts) {
    if (!text) continue;
    for (const [cat, patterns] of Object.entries(KEYWORDS)) {
      for (const re of patterns) {
        const hits = text.match(new RegExp(re.source, "gi"))?.length ?? 0;
        if (hits) {
          scores.set(cat, (scores.get(cat) ?? 0) + Math.min(hits, 5) * weight);
          matched.add(`${cat}:${re.source.replace(/\\b|\\/g, "").slice(0, 30)}`);
        }
      }
    }
  }
  const hinted = categoryFromHint(hint);
  if (hinted) scores.set(hinted, (scores.get(hinted) ?? 0) + 3);
  const ranked = [...scores.entries()].sort(
    (a, b) => b[1] - a[1] || PRIORITY_CATEGORIES.indexOf(a[0] as never) - PRIORITY_CATEGORIES.indexOf(b[0] as never),
  );
  if (!ranked.length) return { category: null, confidence: 0, matched: [] };
  const total = ranked.reduce((s, [, v]) => s + v, 0);
  const [cat, top] = ranked[0];
  return {
    category: isVendorCategory(cat) ? cat : null,
    confidence: Math.round(Math.min(1, (top / total) * Math.min(1, top / 6)) * 100) / 100,
    matched: [...matched].filter((m) => m.startsWith(cat + ":")).slice(0, 6),
  };
}

/** Free-text category from a CSV or prospect ("Event Planner/Stylist") → an ID. */
export function categoryFromHint(hint: string | null | undefined): string | null {
  const h = (hint ?? "").trim();
  if (!h) return null;
  if (isVendorCategory(h)) return h;
  for (const cat of PRIORITY_CATEGORIES) if (KEYWORDS[cat].some((re) => re.test(h))) return cat;
  if (/hair|beauty/i.test(h)) return "makeup_artist";
  if (/styl|hire/i.test(h)) return "decorator";
  if (/photo/i.test(h)) return "photographer";
  if (/video/i.test(h)) return "videographer";
  return null;
}
