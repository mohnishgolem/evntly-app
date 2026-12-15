import { NextResponse, type NextRequest } from "next/server";
import { REFERRAL_COOKIE, REFERRAL_COOKIE_MAX_AGE, isReferralCode, referralDestination } from "@/lib/referrals";

// A referral link (evntlyapp.com/r/CODE, or ?to=vendor for vendors).
// Remembers the code for 30 days (first link wins) and moves on to a URL
// without it. Whether the referral counts is decided once the visitor is
// signed in (ReferralClaim), by the database.
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const dest = referralDestination(request.nextUrl.searchParams.get("to"));
  const res = NextResponse.redirect(new URL(dest, request.url));
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("Cache-Control", "no-store");
  const normalized = code.toLowerCase();
  if (isReferralCode(normalized) && !request.cookies.get(REFERRAL_COOKIE)) {
    res.cookies.set(REFERRAL_COOKIE, normalized, {
      maxAge: REFERRAL_COOKIE_MAX_AGE,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      // Read by ReferralCookieClear in the browser to remove it once used.
      httpOnly: false,
      path: "/",
    });
  }
  return res;
}
