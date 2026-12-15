import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { REFERRAL_COOKIE, isReferralCode } from "@/lib/referrals";
import { ReferralCookieClear } from "@/components/referrals/referral-cookie-clear";

// Hands a remembered referral link to the database once the visitor is
// signed in, then forgets it. The database decides whether it counts (new
// accounts only, once, never yourself, only while referrals are on); either
// way the cookie is cleared so this runs once.
export async function ReferralClaim() {
  const code = (await cookies()).get(REFERRAL_COOKIE)?.value;
  if (!code) return null;
  const session = await getCurrentUser();
  if (!session) return null;
  if (isReferralCode(code)) {
    const supabase = await createClient();
    await supabase.rpc("claim_referral", { p_code: code });
  }
  return <ReferralCookieClear />;
}
