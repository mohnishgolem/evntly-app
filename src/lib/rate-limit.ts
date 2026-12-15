import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

// Server-side rate limits for abuse-prone actions (login, signup, password
// reset, messages, quotes, reports). Supabase Auth's own per-IP limits only
// ever see Vercel's egress IPs (server actions call Auth from the server), so
// they can't tell one visitor from another — these limits use the visitor's
// real IP and/or user id instead.
//
// Counters live in public.rate_limit_buckets behind the check_rate_limit()
// RPC, which only the service role can execute. If the RPC isn't deployed
// (or the service key is missing) the check fails OPEN and logs, so a
// missing migration never locks everyone out of logging in.

export type RateLimitRule = { max: number; windowSeconds: number };

export const RATE_LIMITS = {
  // Per IP: brute-force / credential stuffing.
  loginIp: { max: 20, windowSeconds: 15 * 60 },
  // Per target email: slows guessing one account from many IPs, but
  // generous enough that it can't easily be used to lock a victim out.
  loginEmail: { max: 10, windowSeconds: 15 * 60 },
  // Every attempt counts, including ones Supabase rejects for a weak or
  // leaked password, and vendors on shared Wi-Fi share an IP. 5/hour locked
  // out a vendor (and our own QA) after a few password retries (17 Nov).
  signupIp: { max: 20, windowSeconds: 60 * 60 },
  // Sign-up confirmation codes: guessing a 6-digit code needs ~10^6 tries,
  // so a handful per email per 15 minutes makes that hopeless.
  signupCodeIp: { max: 30, windowSeconds: 15 * 60 },
  signupCodeEmail: { max: 8, windowSeconds: 15 * 60 },
  signupResendIp: { max: 10, windowSeconds: 60 * 60 },
  signupResendEmail: { max: 3, windowSeconds: 60 * 60 },
  // Email links pressed on /auth/confirm (token hashes are unguessable;
  // this only stops floods).
  emailLinkIp: { max: 30, windowSeconds: 15 * 60 },
  passwordResetIp: { max: 5, windowSeconds: 60 * 60 },
  passwordResetEmail: { max: 3, windowSeconds: 60 * 60 },
  mfaVerifyUser: { max: 10, windowSeconds: 15 * 60 },
  messageUser: { max: 30, windowSeconds: 60 },
  quoteUser: { max: 20, windowSeconds: 60 * 60 },
  // Quote links a vendor sends their own enquirers: 20 a day per listing
  // (the action also counts the day's links in the database, since this
  // limiter fails open).
  quoteLinkVendor: { max: 20, windowSeconds: 24 * 60 * 60 },
  reportUser: { max: 10, windowSeconds: 60 * 60 },
  reviewUser: { max: 10, windowSeconds: 60 * 60 },
  // Guests saving a review draft before signing up (server-side drafts).
  reviewDraftIp: { max: 20, windowSeconds: 60 * 60 },
  // Payment actions (checkout, plan changes, reviews), per user.
  paymentUser: { max: 30, windowSeconds: 10 * 60 },
  // Browser error reports (/api/client-errors), per IP.
  clientErrorIp: { max: 20, windowSeconds: 10 * 60 },
  // Anonymous funnel page views (/api/track), per IP.
  pageViewIp: { max: 120, windowSeconds: 10 * 60 },
  // Founding vendor beta: public waitlist form (per IP), feedback and
  // unsubscribe (per user / per IP).
  waitlistIp: { max: 5, windowSeconds: 60 * 60 },
  betaFeedbackUser: { max: 20, windowSeconds: 60 * 60 },
  unsubscribeIp: { max: 30, windowSeconds: 60 * 60 },
  // Vendor journey: private listing drafts saved before an account exists
  // (saved when a step is finished, not per keystroke), suggested wording,
  // and "email me a link" (per IP and per address, so it can't be used to
  // flood someone's inbox).
  listingDraftIp: { max: 60, windowSeconds: 60 * 60 },
  listingAssistIp: { max: 15, windowSeconds: 60 * 60 },
  // Ownership codes: the database also locks after 5 wrong tries.
  ownershipCode: { max: 10, windowSeconds: 60 * 60 },
  listingDraftEmailIp: { max: 5, windowSeconds: 60 * 60 },
  listingDraftEmail: { max: 3, windowSeconds: 24 * 60 * 60 },
  // Passwordless sign-in: sending a code (per IP and per address, so it
  // can't flood an inbox) and checking one (brute force on 6 digits).
  emailCodeIp: { max: 10, windowSeconds: 60 * 60 },
  emailCodeEmail: { max: 5, windowSeconds: 60 * 60 },
  emailCodeVerifyIp: { max: 30, windowSeconds: 15 * 60 },
  emailCodeVerifyEmail: { max: 8, windowSeconds: 15 * 60 },
  // Guests sending a quote request from a vendor page get a sign-in code
  // (resends included). Same limits as the vendor code above, kept separate
  // so one form can't use up the other's.
  guestQuoteIp: { max: 10, windowSeconds: 60 * 60 },
  guestQuoteEmail: { max: 5, windowSeconds: 60 * 60 },
  // ABN Lookup from the finish page (per account).
  abnLookupUser: { max: 30, windowSeconds: 60 * 60 },
  // Inviting people onto a booking (co-planners): per customer, and invite
  // emails per recipient address so it can't be used to flood an inbox.
  bookingInviteUser: { max: 20, windowSeconds: 60 * 60 },
  bookingInviteEmail: { max: 3, windowSeconds: 24 * 60 * 60 },
} satisfies Record<string, RateLimitRule>;

export const RATE_LIMIT_ERROR = "Too many attempts. Please wait a few minutes and try again.";

/** Hash identifiers so raw IPs/emails are never stored in the buckets table. */
export function bucketKey(scope: string, identifier: string): string {
  const digest = createHash("sha256").update(identifier.trim().toLowerCase()).digest("hex");
  return `${scope}:${digest.slice(0, 32)}`;
}

/**
 * The visitor's IP. On Vercel, x-forwarded-for is set by the platform edge
 * (client-supplied values are overwritten), and its first entry is the client.
 */
export function clientIpFrom(h: Headers): string {
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip")?.trim() || "unknown";
}

export async function clientIp(): Promise<string> {
  return clientIpFrom(await headers());
}

/** Returns true when the action is allowed (and records the attempt). */
export async function checkRateLimit(
  scope: keyof typeof RATE_LIMITS,
  identifier: string,
  /** Refuse (rather than allow) when the limiter itself fails: for limits that stop code guessing. */
  opts: { failClosed?: boolean } = {}
): Promise<boolean> {
  const rule = RATE_LIMITS[scope];
  const onFailure = !opts.failClosed;
  const admin = createAdminClient();
  if (!admin) return true;

  // A limiter fault must never take down login/messaging, so any failure —
  // network, missing RPC, or a thrown error — fails open and is logged.
  try {
    // check_rate_limit isn't in the generated types yet. Call it as a method
    // on the client: a detached `admin.rpc` loses `this` and throws.
    const { data, error } = await (
      admin as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>
        ) => Promise<{ data: boolean | null; error: { message: string } | null }>;
      }
    ).rpc("check_rate_limit", {
      p_key: bucketKey(scope, identifier),
      p_max: rule.max,
      p_window_seconds: rule.windowSeconds,
    });
    if (error) {
      console.warn(`rate limit check failed ${onFailure ? "open" : "closed"} (${scope}): ${error.message}`);
      return onFailure;
    }
    return data !== false;
  } catch (err) {
    console.error(`rate limit check threw, failing ${onFailure ? "open" : "closed"} (${scope}):`, err);
    return onFailure;
  }
}
