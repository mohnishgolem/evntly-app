import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { CAMPAIGN_COOKIE, isCampaignTag, isFoundingSource, SOURCE_COOKIE, type FoundingSource } from "@/lib/founding/sources";

/** First-party cookie mirroring the browser's random analytics id (track-client.ts). */
export const VISITOR_COOKIE = "evntly_vid";

// Founding Vendor conversion events (table public.funnel_events). Nothing
// personal is stored: the event, which founding link the visitor came from,
// a short error code, and at most the random per-browser visitor id that
// page_views already uses (customer account steps also keep the account id,
// as page_views does, so test accounts can be excluded). Recording must
// never break the flow it measures.

export const FUNNEL_EVENTS = [
  "claim_click",
  "signup_view",
  "signup_attempt",
  "signup_error",
  "account_created",
  "email_confirmed",
  "listing_started",
  "listing_submitted",
  // Vendor journey (/become-a-vendor). Needs migration 20261130090000.
  "vendor_cta",
  "calculator_used",
  "builder_started",
  "builder_step",
  "builder_preview",
  "suggestion_used",
  "draft_saved",
  "draft_link_sent",
  "draft_resumed",
  "save_clicked",
  "claim_link_opened",
  "listing_created",
  "assisted_requested",
  // Claim funnel (prepared listing → live). Needs migration 20261202100000.
  // ownership_verified and listing_published are recorded by the database
  // (triggers), so every admin path counts them; the rest are recorded here.
  "claim_started",
  "auth_completed",
  "ownership_verified",
  "listing_published",
  "profile_enhanced",
  // Claim-first (20261208090000). Never a code, token, email or ABN in detail.
  "claim_reviewed",
  "code_requested",
  "code_failed",
  "claim_saved",
  "finish_later",
  "abn_added",
  "photo_added",
  "photo_failed",
  "claim_declined",
  // Customer accounts, per post (lib/customer-attribution.ts). Server-only.
  // Needs migration 20261218090000_customer_post_attribution.
  "customer_account_created",
  "customer_email_confirmed",
  // /become-a-vendor A/B exposure (20261224090000): detail = "short" | "long".
  "landing_seen",
] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

/** Events the browser may send to /api/track. The rest are server-only. */
export const CLIENT_FUNNEL_EVENTS: readonly FunnelEvent[] = [
  "landing_seen",
  "claim_click",
  "signup_view",
  "signup_attempt",
  "listing_started",
  "vendor_cta",
  "calculator_used",
  "builder_started",
  "builder_step",
  "builder_preview",
  "save_clicked",
  "claim_started",
  // Claim page actually shown in a browser (link-preview bots don't run scripts).
  "claim_reviewed",
];

export function isFunnelEvent(value: unknown): value is FunnelEvent {
  return FUNNEL_EVENTS.includes(value as FunnelEvent);
}

/** Error codes are stored only when they look like a code ("weak_password"). */
export function funnelDetail(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9_]{1,40}$/.test(value) ? value : null;
}

/** Same shape as the browser's random id (crypto.randomUUID). */
export function visitorIdOk(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value) ? value : null;
}

/**
 * This browser's random analytics id, from the first-party evntly_vid cookie
 * the page sets (see analyticsVisitorId in track-client.ts). Lets server-side
 * steps (account created, email confirmed, listing saved) join the browser's
 * earlier steps. Null under Do Not Track / GPC (the page removes the cookie).
 */
export async function visitorIdFromCookie(): Promise<string | null> {
  try {
    return visitorIdOk((await cookies()).get(VISITOR_COOKIE)?.value);
  } catch {
    return null;
  }
}

/** The founding source remembered by <SourceCookie>, if any. */
export async function foundingSourceFromCookie(): Promise<FoundingSource | null> {
  try {
    const value = (await cookies()).get(SOURCE_COOKIE)?.value;
    return isFoundingSource(value) ? value : null;
  } catch {
    return null;
  }
}

/** The post/link campaign tag remembered by <SourceCookie>, if any. */
export async function foundingCampaignFromCookie(): Promise<string | null> {
  try {
    const value = (await cookies()).get(CAMPAIGN_COOKIE)?.value;
    return isCampaignTag(value) ? value : null;
  } catch {
    return null;
  }
}

/** The claim-funnel steps added by migration 20261202100000. */
export const CLAIM_FUNNEL_EVENTS: readonly FunnelEvent[] = ["claim_started", "auth_completed", "ownership_verified", "listing_published", "profile_enhanced"];

/** The claim-first steps (migration 20261208090000): off until CLAIM_FIRST=on or pilot, as the database refuses them before it. */
export const CLAIM_FIRST_EVENTS: readonly FunnelEvent[] = [
  "claim_reviewed", "code_requested", "code_failed", "claim_saved", "finish_later", "abn_added", "photo_added", "photo_failed", "claim_declined",
];

/**
 * Off unless CLAIM_FUNNEL_EVENTS=on: before migration 20261202100000 the
 * database's event list refuses them (every attempt would log an error).
 */
export function claimFunnelEventsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAIM_FUNNEL_EVENTS === "on";
}

/**
 * Claim-first steps are recorded in pilot mode too: the pilot is what they
 * measure (found on hosted staging: pilot mode recorded none of them).
 */
export function claimFirstEventsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAIM_FIRST === "on" || env.CLAIM_FIRST === "pilot";
}

export async function recordFunnelEvent(
  event: FunnelEvent,
  opts: { source?: FoundingSource | null; campaign?: string | null; detail?: string | null; visitorId?: string | null; userId?: string | null } = {}
): Promise<void> {
  if (CLAIM_FUNNEL_EVENTS.includes(event) && !claimFunnelEventsOn()) return;
  if (CLAIM_FIRST_EVENTS.includes(event) && !claimFirstEventsOn()) return;
  try {
    const admin = createAdminClient();
    if (!admin) return;
    const source = opts.source === undefined ? await foundingSourceFromCookie() : opts.source;
    const campaign = opts.campaign === undefined ? await foundingCampaignFromCookie() : opts.campaign;
    // Not given: this browser's id from its cookie. Pass null for steps taken
    // by someone else (an admin acting on a vendor's listing).
    const visitorId = opts.visitorId === undefined ? await visitorIdFromCookie() : visitorIdOk(opts.visitorId);
    await admin.from("funnel_events").insert({
      event,
      source,
      // Only sent when there is one, so events keep recording if this code is
      // ever live before the funnel_events.campaign migration.
      ...(campaign ? { campaign } : {}),
      // Customer account steps only (so test accounts can be left out of the
      // per-post report). Vendor steps stay anonymous.
      ...(opts.userId && /^[0-9a-f-]{36}$/.test(opts.userId) ? { user_id: opts.userId } : {}),
      detail: funnelDetail(opts.detail),
      visitor_id: visitorId,
    });
  } catch (e) {
    console.error("[funnel] could not record", event, e instanceof Error ? e.message : e);
  }
}
