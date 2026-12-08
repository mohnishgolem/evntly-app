import { campaignFromParams, isCampaignTag, isFoundingSource, sourceFromParams, type FoundingSource } from "@/lib/founding/sources";
import { SOURCE_PARAM_KEYS } from "@/lib/page-views";

// Per-post attribution for CUSTOMERS (people planning an event), separate
// from the founding/vendor cookies (evntly_fv_src) and from a vendor's Share
// profile cookie (evntly_share_src). A post's link, e.g.
// /plan?src=facebook_group&utm_content=c1, is remembered in one first-party
// cookie so the account, quote request and booking that follow can be
// counted per post. It holds only the source name and the post tag: nothing
// personal, nothing ad-related. Pure helpers, used by the proxy, /api/track
// and the server actions (lib/customer-attribution.ts).

/** First-party cookie: "<source>" or "<source>:<campaign>", e.g. facebook_group:c1. */
export const CUSTOMER_SOURCE_COOKIE = "evntly_cust_src";
export const CUSTOMER_SOURCE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export type CustomerTag = { source: FoundingSource; campaign: string | null };

/** Pages a customer post links to: home, Explore, the planner, category pages and vendor profiles. */
export function isCustomerPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/explore" ||
    pathname === "/plan" ||
    pathname.startsWith("/plan/") ||
    /^\/sydney\/[^/]+$/.test(pathname) ||
    /^\/vendor\/[0-9a-f-]{36}$/.test(pathname)
  );
}

/**
 * The tag from link params: ?src= naming a known source (the founding list,
 * e.g. src=facebook_group) plus an optional safe post tag (?utm_content=).
 * Only an explicit ?src= counts: utm_source/utm_medium and ?ref= stay
 * founding-only, so untagged or ad-tagged customer pages aren't credited to
 * a post. A vendor's share_* / quote_link sources aren't in the list, so
 * they give null and share attribution keeps them.
 */
export function customerTagFromParams(params: Record<string, string | string[] | undefined> | null | undefined): CustomerTag | null {
  if (!params?.src) return null;
  const source = sourceFromParams({ src: params.src });
  if (!source) return null;
  return { source, campaign: campaignFromParams(params) };
}

/** The tag of a customer page load (the proxy), else null. */
export function customerTagFromUrl(url: URL): CustomerTag | null {
  if (!isCustomerPath(url.pathname)) return null;
  return customerTagFromSearch(url.searchParams);
}

function customerTagFromSearch(query: URLSearchParams): CustomerTag | null {
  // The beacon's rules (parseSourceParams): known keys, at most 40 characters.
  // An over-long post tag is dropped on its own, so the source still counts.
  const params: Record<string, string> = {};
  for (const key of SOURCE_PARAM_KEYS) {
    const value = query.get(key);
    if (value && value.length <= 40) params[key] = value;
  }
  return customerTagFromParams(params);
}

export function encodeCustomerTag(tag: CustomerTag): string {
  return tag.campaign && isCampaignTag(tag.campaign) ? `${tag.source}:${tag.campaign}` : tag.source;
}

/** The cookie's value back as a tag; anything else (tampered, foreign) is null. */
export function decodeCustomerTag(value: string | null | undefined): CustomerTag | null {
  if (!value) return null;
  const parts = value.split(":");
  if (parts.length > 2) return null;
  const [source, campaign = null] = parts;
  if (!isFoundingSource(source)) return null;
  if (campaign !== null && !isCampaignTag(campaign)) return null;
  return { source, campaign };
}

/**
 * The cookie value to write for this page load, or null to leave it: the
 * first post that brought this browser wins for 30 days. Never written when
 * the browser sends Do Not Track or Global Privacy Control.
 */
export function customerCookieValueToSet(existing: string | null | undefined, tag: CustomerTag | null, optedOut: boolean): string | null {
  if (!tag || optedOut) return null;
  if (decodeCustomerTag(existing)) return null;
  return encodeCustomerTag(tag);
}

/** True when the request carries Do Not Track or Global Privacy Control. */
export function trackingOptOut(headers: Headers): boolean {
  return headers.get("dnt") === "1" || headers.get("sec-gpc") === "1";
}

/**
 * A sign-up's return path with the tag added (?src=&utm_content=), so the
 * confirmation link, often opened in another browser (Mail, Gmail, Safari
 * from Facebook's in-app browser), still says which post it came from. A
 * path that already carries a source (a vendor's share link) is unchanged.
 */
export function withCustomerTag(path: string, tag: CustomerTag | null): string {
  if (!tag || !path.startsWith("/") || path.startsWith("//")) return path;
  const hashAt = path.indexOf("#");
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  const beforeHash = hashAt === -1 ? path : path.slice(0, hashAt);
  const q = beforeHash.indexOf("?");
  const pathname = q === -1 ? beforeHash : beforeHash.slice(0, q);
  const query = new URLSearchParams(q === -1 ? "" : beforeHash.slice(q + 1));
  if (query.has("src") || query.has("utm_source") || query.has("utm_content")) return path;
  query.set("src", tag.source);
  if (tag.campaign && isCampaignTag(tag.campaign)) query.set("utm_content", tag.campaign);
  return `${pathname}?${query}${hash}`;
}

/** The tag carried in a return path (see withCustomerTag); same-site paths only. */
export function customerTagFromNext(next: string | null | undefined): CustomerTag | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  try {
    const url = new URL(next, "https://evntly.invalid");
    if (url.origin !== "https://evntly.invalid") return null;
    return customerTagFromSearch(url.searchParams);
  } catch {
    return null;
  }
}
