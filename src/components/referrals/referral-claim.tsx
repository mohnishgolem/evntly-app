import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { REFERRAL_COOKIE, isReferralCode } from "@/lib/referrals";
import { getReferralSettings } from "@/lib/data/referrals";
import { ReferralCookieClear } from "@/components/referrals/referral-cookie-clear";

// Hands a remembered referral link to the database once the visitor is
// signed in, then forgets it. The database decides whether it counts (new
// accounts only, once, never yourself). While referrals are off, or if the
// call fails, the cookie is kept so a link shared early still counts later.
export async function ReferralClaim() {
  const code = (await cookies()).get(REFERRAL_COOKIE)?.value;
  if (!code) return null;
  const session = await getCurrentUser();
  if (!session) return null;
  if (isReferralCode(code)) {
    if (!(await getReferralSettings()).enabled) return null;
    const supabase = await createClient();
    const { error } = await supabase.rpc("claim_referral", { p_code: code });
    if (error) return null;
  }
  return <ReferralCookieClear />;
}
