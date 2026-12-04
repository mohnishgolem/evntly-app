import { describe, expect, it } from "vitest";
import {
  QUOTE_LINK_SOURCE,
  canSendQuoteLinks,
  isPreviewRequest,
  isQuoteLinkToken,
  quoteLinkDisplayStatus,
  quoteLinkPath,
  quoteLinkUrl,
  quoteLinksMode,
  redactQuoteLinkTokens,
  suggestedQuoteMessage,
  urlHasQuoteLinkToken,
} from "@/lib/quote-links";
import { hashQuoteLinkToken, newQuoteLinkToken } from "@/lib/quote-link-token";
import { quoteDraftSchema, quoteLinkSchema, quoteReplySchema } from "@/lib/quote-schemas";
import { earliestEventDate } from "@/lib/event-dates";

const env = (v?: string) => (v === undefined ? {} : { QUOTE_LINKS: v }) as unknown as NodeJS.ProcessEnv;

describe("tokens", () => {
  it("are 32 random bytes in base64url, stored only as a SHA-256 hex hash", () => {
    const a = newQuoteLinkToken();
    const b = newQuoteLinkToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashQuoteLinkToken(a.token)).toBe(a.hash);
    expect(a.hash).not.toContain(a.token);
  });

  it("checks the shape before hashing anything from a URL", () => {
    expect(isQuoteLinkToken(newQuoteLinkToken().token)).toBe(true);
    expect(isQuoteLinkToken("short")).toBe(false);
    expect(isQuoteLinkToken("a".repeat(44))).toBe(false);
    expect(isQuoteLinkToken("a".repeat(42) + "/")).toBe(false);
    expect(isQuoteLinkToken(undefined)).toBe(false);
  });
});

describe("URLs and redaction", () => {
  const token = "A".repeat(21) + "-_" + "b".repeat(20);

  it("builds /q/<token> on the site", () => {
    expect(quoteLinkPath(token)).toBe(`/q/${token}`);
    expect(quoteLinkUrl(token, "https://evntlyapp.com")).toBe(`https://evntlyapp.com/q/${token}`);
  });

  it("finds and redacts tokens in paths, query strings and encoded return paths", () => {
    expect(urlHasQuoteLinkToken(`https://evntlyapp.com/q/${token}`)).toBe(true);
    expect(urlHasQuoteLinkToken(`/login?next=%2Fq%2F${token}`)).toBe(true);
    expect(urlHasQuoteLinkToken(`/login?next=/q/${token}`)).toBe(true);
    expect(urlHasQuoteLinkToken("/vendor/123")).toBe(false);
    expect(redactQuoteLinkTokens(`https://evntlyapp.com/q/${token}`)).toBe("https://evntlyapp.com/q/*");
    expect(redactQuoteLinkTokens(`https://evntlyapp.com/login?next=%2Fq%2F${token}&x=1`)).toBe("https://evntlyapp.com/login?next=%2Fq%2F*&x=1");
    expect(redactQuoteLinkTokens(`/signup?next=/q/${token}`)).toBe("/signup?next=/q/*");
    expect(redactQuoteLinkTokens("/explore")).toBe("/explore");
  });

  it("has its own page-view source", () => {
    expect(QUOTE_LINK_SOURCE).toBe("quote_link");
  });
});

describe("link previews and HEAD requests are not views", () => {
  const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
  it.each([
    "WhatsApp/2.24.1.78 i",
    "facebookexternalhit/1.1 Facebot Twitterbot/1.0",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "TelegramBot (like TwitterBot)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
    "LinkedInBot/1.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
    "SkypeUriPreview Preview/0.5",
    "Googlebot/2.1",
  ])("%s", (ua) => {
    expect(isPreviewRequest("GET", ua)).toBe(true);
  });
  it("counts a person's browser, but never HEAD or a missing user agent", () => {
    expect(isPreviewRequest("GET", safari)).toBe(false);
    expect(isPreviewRequest("POST", safari)).toBe(false);
    expect(isPreviewRequest("HEAD", safari)).toBe(true);
    expect(isPreviewRequest("GET", "")).toBe(true);
    expect(isPreviewRequest("GET", null)).toBe(true);
  });
});

describe("QUOTE_LINKS flag (off / pilot / on, like CLAIM_FIRST)", () => {
  const live = { status: "approved", is_demo: false };
  it("is off when unset or unknown", () => {
    expect(quoteLinksMode(env())).toBe("off");
    expect(quoteLinksMode(env("off"))).toBe("off");
    expect(quoteLinksMode(env("yes"))).toBe("off");
    expect(canSendQuoteLinks("off", live, true)).toEqual({ ok: false, reason: "off" });
  });
  it("pilot: only ticked listings", () => {
    expect(quoteLinksMode(env("pilot"))).toBe("pilot");
    expect(canSendQuoteLinks("pilot", live, false)).toEqual({ ok: false, reason: "not_pilot" });
    expect(canSendQuoteLinks("pilot", live, true)).toEqual({ ok: true });
  });
  it("on: every approved, non-sample listing", () => {
    expect(quoteLinksMode(env("on"))).toBe("on");
    expect(canSendQuoteLinks("on", live, false)).toEqual({ ok: true });
    expect(canSendQuoteLinks("on", { status: "pending_review", is_demo: false }, true)).toEqual({ ok: false, reason: "not_approved" });
    expect(canSendQuoteLinks("on", { status: "approved", is_demo: true }, true)).toEqual({ ok: false, reason: "sample" });
  });
});

describe("status shown to the vendor", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  const base = { status: "active", expires_at: "2026-12-20T00:00:00Z", first_viewed_at: null, quote_status: null, booking_status: null };
  it("follows active -> opened -> saved -> accepted -> booking confirmed", () => {
    expect(quoteLinkDisplayStatus(base, now)).toBe("active");
    expect(quoteLinkDisplayStatus({ ...base, first_viewed_at: "2026-12-09T00:00:00Z" }, now)).toBe("opened");
    expect(quoteLinkDisplayStatus({ ...base, status: "claimed", quote_status: "quoted" }, now)).toBe("saved");
    expect(quoteLinkDisplayStatus({ ...base, status: "claimed", quote_status: "accepted", booking_status: "pending" }, now)).toBe("accepted");
    expect(quoteLinkDisplayStatus({ ...base, status: "claimed", quote_status: "accepted", booking_status: "confirmed" }, now)).toBe("confirmed");
    expect(quoteLinkDisplayStatus({ ...base, status: "claimed", quote_status: "accepted", booking_status: "completed" }, now)).toBe("confirmed");
  });
  it("shows expired before the daily job runs, and withdrawn", () => {
    expect(quoteLinkDisplayStatus({ ...base, expires_at: "2026-12-09T00:00:00Z" }, now)).toBe("expired");
    expect(quoteLinkDisplayStatus({ ...base, status: "expired" }, now)).toBe("expired");
    expect(quoteLinkDisplayStatus({ ...base, status: "withdrawn" }, now)).toBe("withdrawn");
  });
});

describe("suggested message", () => {
  it("uses the first name when given", () => {
    expect(suggestedQuoteMessage("Jess", "https://evntlyapp.com/q/x")).toBe(
      "Hi Jess, here's your quote. You can see everything included and accept it here: https://evntlyapp.com/q/x"
    );
    expect(suggestedQuoteMessage(null, "https://evntlyapp.com/q/x")).toBe(
      "Hi, here's your quote. You can see everything included and accept it here: https://evntlyapp.com/q/x"
    );
  });
});

describe("validation reuses the quote schemas", () => {
  const reply = { amount: 1800, coverageHours: 5, travelFee: 100, inclusions: ["Lighting"], deliveryDays: null, deposit: 500, cancellationTerms: "", description: "" };
  const event = { eventDate: earliestEventDate(), eventType: "Wedding", location: "Mosman", estimatedGuests: 120, estimatedHours: 5 };
  const ok = { event, reply, note: "", customerFirstName: "Jess" };

  it("are the same schemas the quote actions use", () => {
    expect(quoteReplySchema.safeParse(reply).success).toBe(true);
    expect(quoteDraftSchema.safeParse({ ...event, budgetRange: "$1-2k" }).success).toBe(true);
  });
  it("accepts a complete link", () => {
    expect(quoteLinkSchema.safeParse(ok).success).toBe(true);
    expect(quoteLinkSchema.safeParse({ ...ok, customerFirstName: "" }).success).toBe(true);
  });
  it("refuses a date before tomorrow, a deposit or travel over the total, and long names", () => {
    expect(quoteLinkSchema.safeParse({ ...ok, event: { ...event, eventDate: "2020-01-01" } }).success).toBe(false);
    expect(quoteLinkSchema.safeParse({ ...ok, reply: { ...reply, deposit: 1801 } }).success).toBe(false);
    expect(quoteLinkSchema.safeParse({ ...ok, reply: { ...reply, travelFee: 1801 } }).success).toBe(false);
    expect(quoteLinkSchema.safeParse({ ...ok, customerFirstName: "J".repeat(41) }).success).toBe(false);
    expect(quoteLinkSchema.safeParse({ ...ok, note: "x".repeat(5001) }).success).toBe(false);
  });
  it("wants a suburb, not a street address", () => {
    expect(quoteLinkSchema.safeParse({ ...ok, event: { ...event, location: "12 Smith St, Mosman" } }).success).toBe(false);
  });
});
