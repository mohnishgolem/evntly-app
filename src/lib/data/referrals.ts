import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseReferralSettings, type ReferralSettings } from "@/lib/referrals";

/** Referral switch and amounts (app_settings), once per request. */
export const getReferralSettings = cache(async function getReferralSettings(): Promise<ReferralSettings> {
  const admin = createAdminClient();
  if (!admin) return parseReferralSettings([]);
  const { data } = await admin
    .from("app_settings")
    .select("key, value")
    .in("key", ["referrals_enabled", "referral_friend_cents", "referral_reward_cents", "referral_min_total_cents"]);
  return parseReferralSettings(data ?? []);
});
