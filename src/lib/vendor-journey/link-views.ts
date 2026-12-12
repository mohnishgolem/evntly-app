// Claim-link views for the pilot (2 Dec 2026, Sai: "distinguish genuine
// human page views, automated link previews and claim button clicks").
//
//   link_previewed  a chat app or crawler fetched the page to draw a preview
//                   (Messenger, Instagram, WhatsApp, iMessage, Gmail…)
//   link_viewed     a person's browser loaded the claim page
//   link_opened     the person pressed the claim button (existing event)
//
// What's stored: the event and a coarse client label ("Instagram in-app",
// "Safari", "facebookexternalhit"). Never the token, the IP or the full
// user agent. At most one event of each kind per draft per 30 minutes, so
// reloads and redirects back to the page don't inflate the numbers.

import { draftsDb, logDraftEvent } from "@/lib/vendor-journey/server";
import { hashInviteToken } from "@/lib/founding/tokens";

// Crawlers that fetch a link to draw a preview, not people. Order matters
// only for the label; any match is a preview.
const PREVIEW_BOTS: [RegExp, string][] = [
  [/facebookexternalhit|facebookcatalog|meta-externalagent|Facebot/i, "Meta link preview"],
  [/WhatsApp/i, "WhatsApp preview"],
  [/Twitterbot/i, "X / iMessage preview"],
  [/Slackbot|Slack-ImgProxy/i, "Slack preview"],
  [/TelegramBot/i, "Telegram preview"],
  [/Discordbot/i, "Discord preview"],
  [/LinkedInBot/i, "LinkedIn preview"],
  [/SkypeUriPreview|Teams/i, "Microsoft preview"],
  [/GoogleImageProxy|Google-Safety|Googlebot|google-inspectiontool|APIs-Google/i, "Google crawler"],
  [/bingbot|BingPreview|msnbot/i, "Bing crawler"],
  [/Applebot/i, "Apple crawler"],
  [/Pinterest|redditbot|Embedly|Iframely|vkShare|Yahoo/i, "Link preview"],
  [/\b(bot|crawler|spider|preview|fetch|curl|wget|python-requests|HeadlessChrome)\b/i, "Automated"],
];

export type LinkVisit = { kind: "preview" | "human"; label: string };

/** Classify one request by its user agent. No user agent = automated. */
export function classifyLinkVisit(userAgent: string | null | undefined): LinkVisit {
  const ua = (userAgent ?? "").trim();
  if (!ua) return { kind: "preview", label: "No user agent" };
  for (const [re, label] of PREVIEW_BOTS) if (re.test(ua)) return { kind: "preview", label };
  return { kind: "human", label: clientLabel(ua) };
}

/** A short, non-identifying label for a person's browser. */
export function clientLabel(ua: string): string {
  if (/Instagram/i.test(ua)) return "Instagram in-app";
  if (/FBAN|FBAV|FB_IAB|FB4A|MessengerForiOS|Messenger/i.test(ua)) return "Facebook/Messenger in-app";
  if (/GSA\//i.test(ua)) return "Google app";
  if (/EdgA?\//i.test(ua)) return "Edge";
  if (/CriOS|Chrome\//i.test(ua)) return /Android/i.test(ua) ? "Android Chrome" : "Chrome";
  if (/Firefox|FxiOS/i.test(ua)) return "Firefox";
  if (/Safari\//i.test(ua) && /iPhone|iPad|iPod/i.test(ua)) return "iPhone Safari";
  if (/Safari\//i.test(ua)) return "Safari";
  return "Other browser";
}

const DEDUPE_MS = 30 * 60_000;

/**
 * Record that the claim page for this token was loaded. Never throws, never
 * blocks the page (call it inside after()). Unknown, expired or self-built
 * drafts are ignored: only prepared invitations are measured.
 */
export async function recordClaimVisit(token: string, userAgent: string | null | undefined) {
  try {
    const db = draftsDb();
    if (!db || !token) return;
    const { data } = await db
      .from("vendor_listing_drafts")
      .select("id, origin")
      .eq("token_hash", hashInviteToken(token))
      .maybeSingle();
    const row = data as { id: string; origin: string } | null;
    if (!row || row.origin !== "assisted") return;
    const visit = classifyLinkVisit(userAgent);
    const action = visit.kind === "preview" ? "link_previewed" : "link_viewed";
    const since = new Date(Date.now() - DEDUPE_MS).toISOString();
    const { count } = await db
      .from("vendor_listing_draft_events")
      .select("id", { count: "exact", head: true })
      .eq("draft_id", row.id)
      .eq("action", action)
      .gte("created_at", since);
    if (count) return;
    await logDraftEvent(row.id, action, null, visit.label);
  } catch (e) {
    console.error("[claim-visit] not recorded:", e instanceof Error ? e.message : e);
  }
}
