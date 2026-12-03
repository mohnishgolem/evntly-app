import { categoryDemandPoints } from "./qualify";

// The daily discovery plan: which searches to run today. Categories with the
// fewest live listings come first; Sydney regions rotate day by day so every
// region is searched within one cycle. Each query is phrased to find a
// business's OWN website (directories are excluded by the caller: the
// search adapter's NOT_OFFICIAL filter, or blocked domains in a web search).
//
// At about 5 new candidates per query, 20 queries ≈ 100 candidates a day,
// the engine's hard daily cap. Brave Search API cost at US$5 per 1,000
// queries: 20 a day ≈ US$3 a month (inside its US$5 monthly credit).

export const SYDNEY_REGIONS = [
  "Western Sydney Parramatta Blacktown",
  "South West Sydney Liverpool Campbelltown",
  "Hills District Castle Hill Baulkham Hills",
  "Penrith Blue Mountains Hawkesbury",
  "Inner West Marrickville Leichhardt",
  "Eastern Suburbs Bondi Randwick",
  "North Shore Chatswood Hornsby",
  "Northern Beaches Dee Why Manly",
  "Sutherland Shire Cronulla Miranda",
  "St George Hurstville Kogarah",
  "Canterbury Bankstown",
  "Macarthur Camden Narellan",
] as const;

/** Search phrases per category, aimed at small and mobile businesses. */
export const CATEGORY_PHRASES: Record<string, string[]> = {
  celebrant: ["marriage celebrant naming ceremony", "celebrant vow renewal milestone birthday"],
  makeup_artist: ["mobile makeup artist events engagement", "hair and makeup artist formal party mobile"],
  cakes_desserts: ["custom birthday cakes home cake maker", "dessert table cupcakes cookies events"],
  event_planner: ["event planner birthday engagement party", "party planner stylist baby shower"],
  florist: ["event florist birthdays installations", "florist weddings events studio"],
  caterer: ["party catering birthday engagement", "grazing table catering events"],
  decorator: ["balloon garlands party styling", "kids party setup backdrop hire"],
  mc: ["MC master of ceremonies birthdays engagements", "bilingual wedding MC events"],
  videographer: ["event videographer birthdays engagements"],
  dj: ["party DJ birthdays engagements"],
  photographer: ["event photographer birthdays"],
};

export type PlannedQuery = { category: string; region: string; query: string };

export function dailyQueryPlan(input: { liveByCategory: Record<string, number>; day: number; maxQueries?: number; categories?: string[] }): PlannedQuery[] {
  const max = Math.max(1, Math.min(input.maxQueries ?? 20, 40));
  const cats = (input.categories ?? Object.keys(CATEGORY_PHRASES))
    .filter((c) => CATEGORY_PHRASES[c] && categoryDemandPoints(input.liveByCategory[c] ?? 0) > 0)
    .sort((a, b) => categoryDemandPoints(input.liveByCategory[b] ?? 0) - categoryDemandPoints(input.liveByCategory[a] ?? 0));
  if (!cats.length) return [];
  const out: PlannedQuery[] = [];
  const seen = new Set<string>();
  // Round-robin over categories (most needed first); each pass moves to the
  // next region and phrase so a day spreads across Sydney.
  for (let pass = 0; out.length < max && pass < 50; pass++) {
    for (const category of cats) {
      if (out.length >= max) break;
      const region = SYDNEY_REGIONS[(input.day + pass + cats.indexOf(category)) % SYDNEY_REGIONS.length];
      const phrases = CATEGORY_PHRASES[category];
      const query = `${phrases[pass % phrases.length]} ${region} Sydney`;
      if (seen.has(query)) continue;
      seen.add(query);
      out.push({ category, region, query });
    }
  }
  return out;
}
