import type { PoliteFetcher } from "./fetcher";
import { websiteDomain } from "./normalize";
import type { Candidate } from "./types";

// Free, keyless discovery sources. Both go through PoliteFetcher, so
// robots.txt, the User-Agent, per-host spacing, retries and the cache all
// apply. Every candidate is then verified on its OWN website by the engine;
// these sources only say "this business exists and here is its site".
//
// 1. OpenStreetMap via a public Overpass API instance (ODbL; attribution
//    "© OpenStreetMap contributors" is kept in the evidence). Usage policy:
//    about 10,000 requests/day, identify the client; we send one query per
//    category per run. overpass-api.de disallows /api/ in robots.txt, so the
//    default is the Private.coffee instance (free, no robots rules), and
//    DISCOVERY_OVERPASS_URL can point elsewhere.
// 2. Public directory pages (association member lists etc.) listed in
//    DISCOVERY_DIRECTORY_URLS: outbound links to business websites, within
//    robots.txt. Never competitor marketplaces (see evntly-competitor-scan).

export const DEFAULT_OVERPASS_URL = "https://overpass.private.coffee/api/interpreter";

// Greater Sydney: Hawkesbury/Penrith in the west to the coast, Hornsby to Campbelltown.
export const GREATER_SYDNEY_BBOX = { south: -34.33, west: 150.5, north: -33.42, east: 151.36 } as const;

/** OSM tags per Evntly category, in priority order (most-needed first). */
export const OSM_TAGS: Record<string, { filters: string[]; nameHint?: RegExp }> = {
  florist: { filters: ['["shop"="florist"]'] },
  makeup_artist: { filters: ['["shop"="beauty"]["beauty"~"make_up|makeup|cosmetics"]', '["shop"="beauty"]["name"~"[Mm]ake ?up|[Bb]ridal"]'] },
  cakes_desserts: { filters: ['["shop"="pastry"]', '["shop"="confectionery"]', '["craft"="confectionery"]', '["shop"="bakery"]["name"~"[Cc]ake|[Dd]essert|[Pp]atisserie"]'] },
  event_planner: { filters: ['["office"="event_management"]', '["office"~"company|consulting"]["name"~"[Ee]vent|[Ww]edding [Pp]lan"]'] },
  decorator: { filters: ['["shop"="party"]', '["shop"~"party|craft"]["name"~"[Bb]alloon|[Ss]tyling|[Dd]ecor"]'] },
  venue: { filters: ['["amenity"="events_venue"]', '["amenity"="conference_centre"]'] },
  caterer: { filters: ['["craft"="caterer"]'] },
};

export function overpassQuery(category: string, limit = 40): string | null {
  const tags = OSM_TAGS[category];
  if (!tags) return null;
  const { south, west, north, east } = GREATER_SYDNEY_BBOX;
  const box = `(${south},${west},${north},${east})`;
  // Only places with a website: the engine verifies the business there.
  const parts = tags.filters.flatMap((f) => [`node${f}["website"]${box};`, `way${f}["website"]${box};`]);
  return `[out:json][timeout:60];(${parts.join("")});out tags center ${limit};`;
}

type OsmElement = { type: string; id: number; tags?: Record<string, string>; lat?: number; lon?: number; center?: { lat: number; lon: number } };

export function candidatesFromOverpass(json: unknown, category: string): Candidate[] {
  const elements = ((json as { elements?: OsmElement[] })?.elements ?? []).filter((e) => e.tags?.name && (e.tags.website || e.tags["contact:website"]));
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const e of elements) {
    const t = e.tags!;
    const website = (t.website ?? t["contact:website"])!.trim();
    const dom = websiteDomain(website);
    if (!dom || seen.has(dom) || /facebook|instagram|linktr/i.test(dom)) continue;
    seen.add(dom);
    out.push({
      source: "osm",
      businessName: t.name.slice(0, 160),
      categoryHint: category,
      suburb: t["addr:suburb"] ?? t["addr:city"] ?? null,
      website: /^https?:\/\//i.test(website) ? website : `https://${website}`,
      instagram: t["contact:instagram"] ?? null,
      phone: t.phone ?? t["contact:phone"] ?? null,
      email: t.email ?? t["contact:email"] ?? null,
      sourceUrl: `https://www.openstreetmap.org/${e.type}/${e.id}`,
      notes: "Found on OpenStreetMap (© OpenStreetMap contributors, ODbL)",
    });
  }
  return out;
}

export async function osmCandidates(
  fetcher: Pick<PoliteFetcher, "get">,
  categories: string[],
  opts: { endpoint?: string; perCategory?: number } = {},
): Promise<{ candidates: Candidate[]; errors: string[]; requests: number }> {
  const endpoint = opts.endpoint ?? process.env.DISCOVERY_OVERPASS_URL ?? DEFAULT_OVERPASS_URL;
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  let requests = 0;
  for (const category of categories) {
    const q = overpassQuery(category, opts.perCategory ?? 40);
    if (!q) continue;
    requests++;
    const r = await fetcher.get(`${endpoint}?data=${encodeURIComponent(q)}`, { json: true });
    if (!r.ok) {
      errors.push(`OpenStreetMap (${category}): ${r.reason}${r.status ? ` ${r.status}` : ""}`);
      continue;
    }
    try {
      candidates.push(...candidatesFromOverpass(JSON.parse(r.body), category));
    } catch {
      errors.push(`OpenStreetMap (${category}): unreadable response`);
    }
  }
  return { candidates, errors, requests };
}

// Directories, marketplaces, socials and booking platforms aren't a business's own site.
const NOT_A_BUSINESS_SITE = /(facebook|instagram|tiktok|linkedin|youtube|pinterest|twitter|x\.com|google|apple|bing|yelp|yellowpages|truelocal|hipages|easyweddings|eventheroes|bark|airtasker|oneflare|gumtree|weddingwire|hitched|wix|squarespace|wordpress\.org|gov\.au|openstreetmap|celebrants\.org\.au)\./i;

/** Outbound links on a directory page → candidates (name = link text). */
export function candidatesFromDirectoryHtml(html: string, pageUrl: string, categoryHint: string | null): Candidate[] {
  const own = websiteDomain(pageUrl);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url: URL;
    try {
      url = new URL(m[1], pageUrl);
    } catch {
      continue;
    }
    const dom = websiteDomain(url.toString());
    if (!dom || dom === own || !/^https?:$/.test(url.protocol) || NOT_A_BUSINESS_SITE.test(dom + ".") || seen.has(dom)) continue;
    const name = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (name.length < 3 || name.length > 80 || /^(https?:|www\.|visit|website|click|more|read)/i.test(name)) continue;
    seen.add(dom);
    out.push({ source: "directory", businessName: name, categoryHint, website: url.origin + "/", sourceUrl: pageUrl, notes: `Listed on ${own}` });
  }
  return out;
}

export async function directoryCandidates(
  fetcher: Pick<PoliteFetcher, "get">,
  seeds: { url: string; category: string | null }[],
): Promise<{ candidates: Candidate[]; errors: string[] }> {
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  for (const s of seeds) {
    const r = await fetcher.get(s.url);
    if (!r.ok) {
      errors.push(`Directory ${s.url}: ${r.reason}${r.status ? ` ${r.status}` : ""}`);
      continue;
    }
    candidates.push(...candidatesFromDirectoryHtml(r.body, r.url, s.category));
  }
  return { candidates, errors };
}

/** DISCOVERY_DIRECTORY_URLS="category|https://…, category|https://…" */
export function directorySeedsFromEnv(env: Record<string, string | undefined> = process.env): { url: string; category: string | null }[] {
  return (env.DISCOVERY_DIRECTORY_URLS ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [cat, url] = s.includes("|") ? s.split("|") : [null, s];
      return { url: url!.trim(), category: cat?.trim() || null };
    })
    .filter((s) => /^https:\/\//.test(s.url));
}
