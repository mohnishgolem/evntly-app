import { SITE_URL } from "@/lib/config";

// Where a founding-vendor applicant came from. Stored on the application
// (beta_applications.source) — no other tracking, no personal data.
export const FOUNDING_SOURCES = [
  { value: "instagram_bio", label: "Instagram bio", utm: { source: "instagram", medium: "bio" } },
  { value: "instagram_story", label: "Instagram Stories", utm: { source: "instagram", medium: "story" } },
  { value: "instagram_dm", label: "Instagram DMs", utm: { source: "instagram", medium: "dm" } },
  { value: "waitlist_email", label: "Waitlist email", utm: { source: "waitlist", medium: "email" } },
  { value: "direct_outreach", label: "Direct outreach", utm: { source: "outreach", medium: "direct" } },
  { value: "meta_ads", label: "Meta ads (paid)", utm: { source: "meta", medium: "paid" } },
  // Needs migration 20261201090000_founding_facebook_email_sources (CHECK constraints).
  { value: "facebook_group", label: "Facebook groups", utm: { source: "facebook", medium: "group" } },
  { value: "facebook_dm", label: "Facebook DMs", utm: { source: "facebook", medium: "dm" } },
  { value: "email_outreach", label: "Email outreach", utm: { source: "outreach", medium: "email" } },
  { value: "referral", label: "Vendor referral", utm: null },
  { value: "direct", label: "Direct / other", utm: null },
] as const;

export type FoundingSource = (typeof FOUNDING_SOURCES)[number]["value"];

export const FOUNDING_CAMPAIGN = "founding_vendors";

/** Founding Vendor places (badge + search perks). A programme size, not a target. */
export const FOUNDING_GOAL = 200;
/**
 * The goal the admin dashboard and daily report track since 1 Dec 2026:
 * genuine live vendors (approved, non-sample listings), 3–5 per category.
 * Replaced the 200-sign-up target.
 */
export const LIVE_VENDOR_GOAL = 50;
export const FOUNDING_PATH = "/founding-vendors";
export const CLAIM_PATH = "/founding-vendors/claim";

/** Cookie that remembers the source between the landing page and claiming. */
export const SOURCE_COOKIE = "evntly_fv_src";
/** Cookie that remembers which post or link (?utm_content=) brought the visitor. */
export const CAMPAIGN_COOKIE = "evntly_fv_cmp";
/** Cookie that remembers a founding vendor's referral code (?ref=) until claiming. */
export const REF_COOKIE = "evntly_fv_ref";

/** Referral codes are 8–12 lowercase letters/digits (see the referrals migration). */
export function isReferralCode(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{8,12}$/.test(value);
}

/** The referral code from ?ref=, normalised, or null. */
export function referralFromParams(params: Record<string, string | string[] | undefined>): string | null {
  const raw = Array.isArray(params.ref) ? params.ref[0] : params.ref;
  const code = raw?.trim().toLowerCase();
  return isReferralCode(code) ? code : null;
}

/** An approved founding vendor's shareable invite link. */
export function referralLink(code: string, base = SITE_URL) {
  const url = new URL(FOUNDING_PATH, base);
  url.searchParams.set("ref", code);
  return url.toString();
}

/**
 * Campaign tags name the post or link a visitor came from (utm_content=reel-a-1117,
 * link_in_bio, dm-batch3). Lowercase letters, digits, "_" and "-", 1–40 chars.
 */
export function isCampaignTag(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(value);
}

/**
 * A link tag as typed into a post: lowercased, with trailing punctuation or
 * invisible characters dropped. Links pasted into Facebook group posts and
 * Messenger often end with the sentence's full stop, a bracket or an emoji
 * that the app turns into part of the link ("utm_content=grp1130_swf."),
 * which then failed the tag check and was stored as no campaign at all.
 */
export function cleanLinkTag(raw: string | undefined | null): string {
  return (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+$/u, "");
}

/** The campaign tag from ?utm_content= (or the short ?c=), normalised, or null. */
export function campaignFromParams(params: Record<string, string | string[] | undefined>): string | null {
  for (const key of ["utm_content", "c"]) {
    const raw = params[key];
    const value = cleanLinkTag(Array.isArray(raw) ? raw[0] : raw);
    if (isCampaignTag(value)) return value;
  }
  return null;
}

/**
 * Source and campaign for a server-side step: the page's own link tags win
 * (as in /api/track), else the cookies <SourceCookie> saved. A tagged source
 * without a campaign doesn't inherit an older post's campaign.
 */
export function resolveFoundingTags(
  page: { source: FoundingSource | null; campaign: string | null } | null,
  cookie: { source: FoundingSource | null; campaign: string | null }
): { source: FoundingSource | null; campaign: string | null } {
  if (page?.source) return { source: page.source, campaign: page.campaign };
  return { source: cookie.source, campaign: page?.campaign ?? cookie.campaign };
}

/**
 * A link to another vendor page that keeps this visit's tags, so the next
 * page (e.g. the listing builder) can credit the post even where the
 * browser drops cookies between pages (Facebook's in-app browser).
 */
export function withFoundingTags(
  path: string,
  { source, campaign = null, referral = null }: { source: FoundingSource | null; campaign?: string | null; referral?: string | null }
): string {
  const query = new URLSearchParams();
  if (source) query.set("src", source);
  if (campaign && isCampaignTag(campaign)) query.set("utm_content", campaign);
  if (referral && isReferralCode(referral)) query.set("ref", referral);
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/** A landing-page link for one post: its source plus a campaign tag. */
export function campaignLink(source: FoundingSource, campaign: string, base = SITE_URL) {
  if (!isCampaignTag(campaign)) throw new Error(`Invalid campaign tag: ${campaign}`);
  const url = new URL(FOUNDING_PATH, base);
  url.searchParams.set("src", source);
  url.searchParams.set("utm_content", campaign);
  return url.toString();
}

export function isFoundingSource(value: unknown): value is FoundingSource {
  return FOUNDING_SOURCES.some((s) => s.value === value);
}

export function sourceLabel(value: string) {
  return FOUNDING_SOURCES.find((s) => s.value === value)?.label ?? value;
}

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => cleanLinkTag(Array.isArray(v) ? v[0] : v);

const PAID_MEDIUMS = new Set(["paid", "paid_social", "paidsocial", "cpc", "ppc", "ad", "ads", "boost"]);

/** Short ?src= values already used in sent links, mapped to their source. */
const SRC_ALIASES = new Map<string, FoundingSource>([
  // Outreach emails went out with ?src=email; the waitlist invite has its own source.
  ["email", "email_outreach"],
]);

/** Maps ?utm_source=&utm_medium= (or ?src=<source>) to a known source, else null. */
export function sourceFromParams(params: Params): FoundingSource | null {
  const src = first(params.src);
  if (isFoundingSource(src)) return src;
  const alias = SRC_ALIASES.get(src);
  if (alias) return alias;
  if (referralFromParams(params)) return "referral";
  const source = first(params.utm_source);
  const medium = first(params.utm_medium);
  if (!source) return null;
  // Paid Instagram/Facebook traffic (boosts and Ads Manager) is its own source,
  // so ad spend can be judged on its own sign-ups.
  if (["meta", "facebook", "fb", "instagram", "ig"].includes(source) && PAID_MEDIUMS.has(medium)) return "meta_ads";
  if (source === "instagram" || source === "ig") {
    if (medium.startsWith("story") || medium === "stories") return "instagram_story";
    if (medium === "dm" || medium === "dms") return "instagram_dm";
    return "instagram_bio";
  }
  // Organic Facebook: group posts and Messenger replies. Other organic
  // Facebook links stay "direct".
  if (source === "facebook" || source === "fb") {
    if (medium === "group" || medium === "groups") return "facebook_group";
    if (medium === "dm" || medium === "dms" || medium === "messenger") return "facebook_dm";
  }
  if (source === "outreach" && medium === "email") return "email_outreach";
  if (source === "waitlist" || (medium === "email" && source !== "outreach")) return "waitlist_email";
  if (source === "outreach") return "direct_outreach";
  return "direct";
}

/** Shareable landing-page link for a source, with UTM tags. */
export function foundingShareLink(source: FoundingSource, base = SITE_URL) {
  const entry = FOUNDING_SOURCES.find((s) => s.value === source);
  const url = new URL(FOUNDING_PATH, base);
  if (entry?.utm) {
    url.searchParams.set("utm_source", entry.utm.source);
    url.searchParams.set("utm_medium", entry.utm.medium);
    url.searchParams.set("utm_campaign", FOUNDING_CAMPAIGN);
  }
  return url.toString();
}

/** True for paths under /founding-vendors — vendors signing up from there return to it. */
/**
 * Claim-page return links carry ?go=1: someone who tapped "Claim" and then
 * signed up or logged in has already said yes, so the claim page claims for
 * them and moves on to the listing form, instead of asking them to tap Claim
 * a second time.
 */
export const AUTO_CLAIM_PARAM = "go";

export function withAutoClaim(claimPath: string): string {
  const [pathname, query = ""] = claimPath.split("?");
  const params = new URLSearchParams(query);
  params.set(AUTO_CLAIM_PARAM, "1");
  return `${pathname}?${params}`;
}

export function wantsAutoClaim(params: Record<string, string | string[] | undefined>): boolean {
  const value = params[AUTO_CLAIM_PARAM];
  return (Array.isArray(value) ? value[0] : value) === "1";
}

export function isFoundingPath(path: string | null | undefined) {
  return !!path && (path === FOUNDING_PATH || path.startsWith(`${FOUNDING_PATH}/`) || path.startsWith(`${FOUNDING_PATH}?`));
}

/**
 * The cookie strings <SourceCookie> writes for a founding landing. A new
 * campaign tag replaces the old one; a new tagged source without a campaign
 * clears the old campaign, so an earlier post's tag is never paired with a
 * later, different link. An untagged visit (no source) changes nothing.
 */
export function foundingCookieWrites(
  { source, referral = null, campaign = null }: { source: FoundingSource | null; referral?: string | null; campaign?: string | null },
  secure: boolean,
): string[] {
  const opts = (maxAge: number) => `; path=/; max-age=${maxAge}; samesite=lax${secure ? "; secure" : ""}`;
  const keep = opts(60 * 60 * 24 * 30);
  const writes: string[] = [];
  if (source) writes.push(`${SOURCE_COOKIE}=${source}${keep}`);
  if (referral) writes.push(`${REF_COOKIE}=${referral}${keep}`);
  if (campaign) writes.push(`${CAMPAIGN_COOKIE}=${campaign}${keep}`);
  else if (source) writes.push(`${CAMPAIGN_COOKIE}=${opts(0)}`);
  return writes;
}
