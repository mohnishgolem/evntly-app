// Refer a friend / refer a vendor (Sai, 15 Dec 2026). Everyone signed in has
// one link, evntlyapp.com/r/CODE. Opening it remembers the code for 30 days
// (a cookie holding only the code) so it survives signing up and
// confirming an email; once signed in, ReferralClaim hands it to the
// database, which decides whether it counts. Rewards are Evntly credit,
// given when the referred person's first booking is completed.

import { formatAud } from "@/lib/payments/money";

export const REFERRAL_COOKIE = "evntly_ref";
export const REFERRAL_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

/** Codes are 8 lower-case letters and digits (referral_codes.code). */
export function isReferralCode(v: unknown): v is string {
  return typeof v === "string" && /^[a-z0-9]{8}$/.test(v);
}

/** Where a referral link sends people: customers to explore, vendors to the vendor sign-up. */
export function referralDestination(to: string | null | undefined) {
  return to === "vendor" ? "/become-a-vendor" : "/explore";
}

export function referralLink(siteUrl: string, code: string, to: "friend" | "vendor") {
  const base = `${siteUrl.replace(/\/$/, "")}/r/${code}`;
  return to === "vendor" ? `${base}?to=vendor` : base;
}

export type ReferralSettings = { enabled: boolean; friendCents: number; rewardCents: number; minTotalCents: number };

export function parseReferralSettings(rows: { key: string; value: string | null }[]): ReferralSettings {
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const cents = (k: string, d: number) => {
    const n = Number(get(k));
    return Number.isInteger(n) && n >= 0 ? n : d;
  };
  return {
    enabled: get("referrals_enabled") === "true",
    friendCents: cents("referral_friend_cents", 2000),
    rewardCents: cents("referral_reward_cents", 2000),
    minTotalCents: cents("referral_min_total_cents", 30_000),
  };
}

/** Ready-made share text (Evntly's own words). */
export function friendShareText(s: ReferralSettings, link: string) {
  return `I'm using Evntly to find event vendors in Sydney. Here's up to ${formatAud(s.friendCents)} off your first booking through it: ${link}`;
}

export function vendorShareText(link: string) {
  return `Evntly is a Sydney app where customers find and book event vendors. Listing is free. Join here: ${link}`;
}
