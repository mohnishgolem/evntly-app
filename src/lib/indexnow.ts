import { createHash } from "node:crypto";
import { SITE_URL, type VendorCategory } from "@/lib/config";
import { categoryIntro, categoryPages, categoryTips, categoryTitle } from "@/lib/seo";

// IndexNow tells Bing (and Yandex, Naver, Seznam) that a page is new, has
// changed or is gone, so it's crawled within hours instead of whenever Bing
// next reads the sitemap. Bing's index also feeds AI answers such as Copilot
// and ChatGPT search, so a listing has to be in it to be recommended there.
//
// The key is public by design: search engines fetch /<key>.txt from the site
// to check the submitter owns the host. It is not a secret.
export const INDEXNOW_KEY = "05b4741088825f6ee36d74fca56f557c";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

// Bump to resend the static pages below once (e.g. after rewriting them).
const STATIC_PAGES_VERSION = "1";
const STATIC_PATHS = ["/", "/explore", "/plan", "/how-it-works", "/help"];

// Listing fields a visitor sees on /vendor/<id>. Counters that move on their
// own (response time, acceptance rate, availability) are left out so a
// listing is only resubmitted when its page really changed.
export const LISTING_FINGERPRINT_COLUMNS =
  "id, name, bio, description, service_type, city, postcode, avatar_url, portfolio_urls, event_types, languages, packages, pricing_model, base_price, price_display, price_from, locations_serviced, review_count, rating, founding_vendor, verified" as const;

export type ListingForIndexNow = { id: string; service_type: string } & Record<string, unknown>;

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}

/**
 * Every public URL we want search engines to know about, each with a
 * fingerprint of what's on the page. A category page changes when a listing
 * in it is added, edited or removed, or when its copy changes in code.
 */
export function currentFingerprints(listings: ListingForIndexNow[]): Map<string, string> {
  const pages = new Map<string, string>();
  const byCategory = new Map<string, string[]>();

  for (const l of [...listings].sort((a, b) => a.id.localeCompare(b.id))) {
    const fp = hash(l);
    pages.set(`${SITE_URL}/vendor/${l.id}`, fp);
    byCategory.set(l.service_type, [...(byCategory.get(l.service_type) ?? []), `${l.id}:${fp}`]);
  }

  for (const p of categoryPages()) {
    const members = byCategory.get(p.category) ?? [];
    // Empty category pages are noindex; leave them out until one is listed.
    if (members.length === 0) continue;
    const copy = [categoryTitle(p.category), categoryIntro(p.category), categoryTips(p.category as VendorCategory)];
    pages.set(`${SITE_URL}${p.path}`, hash([copy, members]));
  }

  for (const path of STATIC_PATHS) {
    pages.set(path === "/" ? SITE_URL : `${SITE_URL}${path}`, `static-v${STATIC_PAGES_VERSION}`);
  }
  return pages;
}

/**
 * What to tell IndexNow: URLs that are new or changed since the last
 * successful submission, plus URLs we sent before that are gone (a removed
 * listing now 404s, and IndexNow wants those too so they drop out quickly).
 */
export function changedUrls(current: Map<string, string>, previous: Map<string, string>) {
  const changed: string[] = [];
  for (const [url, fp] of current) if (previous.get(url) !== fp) changed.push(url);
  const removed = [...previous.keys()].filter((url) => !current.has(url));
  return { changed, removed, urls: [...changed, ...removed] };
}

/** POST the URLs to IndexNow. True when the engine accepted them (200/202). */
export async function submitToIndexNow(urls: string[], fetcher: typeof fetch = fetch): Promise<boolean> {
  if (urls.length === 0) return true;
  const host = new URL(SITE_URL).host;
  const res = await fetcher(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host,
      key: INDEXNOW_KEY,
      keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`,
      // IndexNow takes up to 10,000 URLs per request.
      urlList: urls.slice(0, 10_000),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  return res.status === 200 || res.status === 202;
}
