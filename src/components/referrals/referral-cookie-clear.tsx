"use client";

import { useEffect } from "react";
import { REFERRAL_COOKIE } from "@/lib/referrals";

export function ReferralCookieClear() {
  useEffect(() => {
    document.cookie = `${REFERRAL_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
  }, []);
  return null;
}
