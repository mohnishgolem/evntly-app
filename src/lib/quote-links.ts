import { SITE_URL } from "@/lib/config";
import { isBotUserAgent } from "@/lib/page-views";

// "Send an Evntly quote" links (docs/product/vendor-quote-link.md): a vendor
// sends their own enquirer a private /q/<token> link to an itemised quote.
// Pure helpers, safe on the client too (token generation and hashing need
// node:crypto and live in lib/quote-link-token.ts).

/** page_views.source for visits from a quote page to the vendor's profile. */
export const QUOTE_LINK_SOURCE = "quote_link";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Cheap shape check before hashing anything from a URL. */
export function isQuoteLinkToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

/** Any quote link page (/q/...), whether or not the token is valid. */
export function isQuoteLinkPath(pathname: string | null | undefined) {
  return pathname === "/q" || !!pathname?.startsWith("/q/");
}

export function quoteLinkPath(token: string) {
  return `/q/${token}`;
}

export function quoteLinkUrl(token: string, base = SITE_URL) {
  return new URL(quoteLinkPath(token), base).toString();
}

// A token in a path (/q/<token>) or a return path in a query string, plain
// or encoded (?next=%2Fq%2F<token>).
const IN_URL = /(\/|%2F)q(\/|%2F)[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/gi;

export function urlHasQuoteLinkToken(url: string | null | undefined) {
  if (!url) return false;
  IN_URL.lastIndex = 0;
  return IN_URL.test(url);
}

/** The same URL with every quote token replaced by "*", for analytics and logs. */
export function redactQuoteLinkTokens(url: string) {
  return url.replace(IN_URL, (_m, a: string, b: string) => `${a}q${b}*`);
}

// Apps that fetch a link to draw its preview card (WhatsApp, iMessage,
// Instagram/Facebook, Telegram, Slack, Discord, LinkedIn, Skype, search
// engines), on top of the crawlers /api/track already ignores.
const PREVIEW_USER_AGENT =
  /whatsapp|facebookexternalhit|facebot|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|skypeuripreview|pinterest|redditbot|embedly|iframely|vkshare|applebot|googlebot|google-pagerenderer|bingbot|duckduckbot|yandex|baiduspider/i;

/**
 * True when a request to a quote page must not count as a customer opening
 * it: link-preview bots, crawlers, HEAD requests and requests without a
 * user agent. (Opening the page never changes anything either way.)
 */
export function isPreviewRequest(method: string, userAgent: string | null | undefined) {
  if (method.toUpperCase() === "HEAD") return true;
  if (!userAgent) return true;
  return PREVIEW_USER_AGENT.test(userAgent) || isBotUserAgent(userAgent);
}

// ---------------------------------------------------------------------------
// QUOTE_LINKS flag: unset/off = hidden; pilot = listings an admin ticked;
// on = every approved, non-sample listing (same shape as CLAIM_FIRST).
// ---------------------------------------------------------------------------

export type QuoteLinksMode = "off" | "pilot" | "on";

export function quoteLinksMode(env: NodeJS.ProcessEnv = process.env): QuoteLinksMode {
  return env.QUOTE_LINKS === "on" || env.QUOTE_LINKS === "pilot" ? env.QUOTE_LINKS : "off";
}

export type QuoteLinkEligibility = { ok: true } | { ok: false; reason: "off" | "not_pilot" | "not_approved" | "sample" };

export function canSendQuoteLinks(
  mode: QuoteLinksMode,
  listing: { status: string | null; is_demo: boolean | null },
  inPilot: boolean
): QuoteLinkEligibility {
  if (mode === "off") return { ok: false, reason: "off" };
  if (listing.is_demo) return { ok: false, reason: "sample" };
  if (listing.status !== "approved") return { ok: false, reason: "not_approved" };
  if (mode === "pilot" && !inPilot) return { ok: false, reason: "not_pilot" };
  return { ok: true };
}

export const ELIGIBILITY_MESSAGE: Record<Exclude<QuoteLinkEligibility, { ok: true }>["reason"], string> = {
  off: "Quote links aren't available yet.",
  not_pilot: "Quote links are being tried with a few vendors first. We'll let you know when they're open to everyone.",
  not_approved: "Quote links open once your listing is live. We'll email you when it's approved.",
  sample: "Sample listings can't send quote links.",
};

// ---------------------------------------------------------------------------
// What the vendor sees for each link
// ---------------------------------------------------------------------------

export type QuoteLinkDisplayStatus = "active" | "opened" | "saved" | "accepted" | "confirmed" | "expired" | "withdrawn";

export const QUOTE_LINK_STATUS_LABEL: Record<QuoteLinkDisplayStatus, string> = {
  active: "Active (not opened)",
  opened: "Opened",
  saved: "Saved by the customer",
  accepted: "Accepted",
  confirmed: "Booking confirmed",
  expired: "Expired",
  withdrawn: "Withdrawn",
};

export function quoteLinkDisplayStatus(
  link: {
    status: string;
    expires_at: string;
    first_viewed_at: string | null;
    quote_status?: string | null;
    booking_status?: string | null;
  },
  now = new Date()
): QuoteLinkDisplayStatus {
  if (link.status === "withdrawn") return "withdrawn";
  if (link.status === "claimed") {
    if (link.booking_status === "confirmed" || link.booking_status === "completed") return "confirmed";
    if (link.quote_status === "accepted") return "accepted";
    return "saved";
  }
  if (link.status === "expired" || new Date(link.expires_at).getTime() <= now.getTime()) return "expired";
  return link.first_viewed_at ? "opened" : "active";
}

const NAME_MAX = 40;

// C0 and C1 controls, zero-width characters, line/paragraph separators and
// bidi overrides, as code point ranges (built here so no invisible character
// sits in the source).
const UNSAFE_RANGES: [number, number][] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0xfeff, 0xfeff],
];
const hex4 = (n: number) => n.toString(16).padStart(4, "0");
const UNSAFE_NAME_CHARS = new RegExp(`[${UNSAFE_RANGES.map(([a, b]) => `\\u${hex4(a)}-\\u${hex4(b)}`).join("")}]`, "g");

/**
 * The customer's first name for the vendor's "saved your quote" email: the
 * first word of their profile name, control characters removed, at most 40
 * characters. Nothing usable gives "Your customer".
 */
export function customerFirstName(meta: Record<string, unknown> | null | undefined): string {
  const full = typeof meta?.full_name === "string" ? meta.full_name : "";
  const first = full.replace(UNSAFE_NAME_CHARS, " ").trim().split(/\s+/)[0] ?? "";
  return first.slice(0, NAME_MAX).trim() || "Your customer";
}

/** The short message the vendor can edit and paste into their own DM, email or text. */
export function suggestedQuoteMessage(firstName: string | null | undefined, url: string) {
  const name = firstName?.trim();
  return `Hi${name ? ` ${name}` : ""}, here's your quote. You can see everything included and accept it here: ${url}`;
}
