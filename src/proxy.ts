import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { buildCsp, generateNonce } from "@/lib/csp";
import { isNonCanonicalHost } from "@/lib/canonical-host";
import { isUnknownCategoryPage } from "@/lib/category-page-paths";
import { withoutTrailingBackslash } from "@/lib/trailing-backslash";
import { BOOK_INTENT_COOKIE, BOOK_INTENT_MAX_AGE_SECONDS, bookIntentPath, bookIntentRedirect } from "@/lib/booking-intent";
import { SHARE_SOURCE_COOKIE, SHARE_SOURCE_MAX_AGE_SECONDS, shareSourceFromUrl } from "@/lib/share-profile";
import { MODE_COOKIE, MODE_MAX_AGE_SECONDS, modeForPath } from "@/lib/account-mode";
import { LANDING_ARM_COOKIE, LANDING_ARM_MAX_AGE_SECONDS, chooseLandingArm, landingTestOn } from "@/lib/vendor-landing-test";
import { CUSTOMER_SOURCE_COOKIE, CUSTOMER_SOURCE_MAX_AGE_SECONDS, customerCookieValueToSet, customerTagFromUrl, trackingOptOut } from "@/lib/customer-source";

// Next.js 16 renamed Middleware to Proxy (same runtime semantics).
// This refreshes the Supabase session cookie. Public pages (home, explore,
// vendor detail) must never redirect — they render with zero auth.
//
// Signed-out page loads under the account-only sections below go straight
// to login here, before anything renders. The pages check the session
// themselves too (that's the real gate); this only keeps the redirect an
// immediate 307 now that pages stream behind app/loading.tsx, where a
// redirect from the page itself becomes a delayed client-side one.
//
// It also sets a nonce-based Content-Security-Policy for every page: Next.js
// reads the nonce from the request's CSP header and stamps it on its scripts.
//
// /vendor/<id>?book=1 (back from sign-up to book) becomes a short-lived
// cookie plus a redirect to the clean URL; see lib/booking-intent.ts.
// /vendor/<id>?src=share_* (a vendor's Share profile link) sets a cookie for
// that vendor's page; see lib/share-profile.ts.
//
// A /vendor/<id> page for a listing the visitor can't see (suspended,
// pending, removed or a bad id) gets a real 404 here: the page itself
// streams behind app/loading.tsx, so its notFound() could only send a 200.
// The lookup uses the visitor's own session, so it matches what the page
// would show (admins can still open any listing).
export async function proxy(request: NextRequest) {
  // A mangled link such as /plan%5C goes to the page it meant, not a 500.
  const cleanPath = request.method === "GET" || request.method === "HEAD" ? withoutTrailingBackslash(request.nextUrl.pathname) : null;
  if (cleanPath) {
    // A plain URL: nextUrl would put a trailing slash back.
    const url = new URL(request.url);
    url.pathname = cleanPath;
    return NextResponse.redirect(url, 308);
  }

  const csp = buildCsp(generateNonce());
  // Business/planning mode follows the area being opened (presentation only,
  // see lib/account-mode.ts). Set on the request too, so this very render
  // shows the right navigation. Only for visitors with a session cookie.
  const mode = request.method === "GET" && hasSessionCookie(request) ? modeForPath(request.nextUrl.pathname) : null;
  const setMode = mode && request.cookies.get(MODE_COOKIE)?.value !== mode ? mode : null;
  if (setMode) request.cookies.set(MODE_COOKIE, setMode);
  // Vendor landing A/B test (lib/vendor-landing-test.ts): pick the arm before
  // the page renders, on the request too, so this very render uses it.
  const landing =
    request.method === "GET" && request.nextUrl.pathname === "/become-a-vendor"
      ? chooseLandingArm({
          cookie: request.cookies.get(LANDING_ARM_COOKIE)?.value,
          param: request.nextUrl.searchParams.get("v"),
          userAgent: request.headers.get("user-agent"),
          testOn: landingTestOn(),
          random: Math.random(),
        })
      : null;
  if (landing?.set) request.cookies.set(LANDING_ARM_COOKIE, landing.arm);
  const requestHeaders = new Headers(request.headers);
  if (setMode || landing?.set) requestHeaders.set("cookie", request.cookies.toString());
  requestHeaders.set("Content-Security-Policy", csp);

  const { response, signedIn, supabase } = await updateSession(request, requestHeaders);

  const { pathname, search } = request.nextUrl;
  // A customer page opened from a tagged post (?src=facebook_group&
  // utm_content=c1): remember the first one for 30 days (first-party, the tag
  // only), so the account and quote request that follow are credited to it.
  // Set before any redirect below, which copies these cookies.
  if (request.method === "GET") {
    const value = customerCookieValueToSet(request.cookies.get(CUSTOMER_SOURCE_COOKIE)?.value, customerTagFromUrl(request.nextUrl), trackingOptOut(request.headers));
    if (value) {
      response.cookies.set(CUSTOMER_SOURCE_COOKIE, value, {
        path: "/",
        maxAge: CUSTOMER_SOURCE_MAX_AGE_SECONDS,
        sameSite: "lax",
        httpOnly: true,
        secure: request.nextUrl.protocol === "https:",
      });
    }
  }
  const intent = request.method === "GET" || request.method === "HEAD" ? bookIntentRedirect(request.nextUrl) : null;
  if (intent) {
    const redirect = NextResponse.redirect(intent.clean, 307);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    redirect.cookies.set(BOOK_INTENT_COOKIE, "1", {
      path: bookIntentPath(intent.vendorId),
      maxAge: BOOK_INTENT_MAX_AGE_SECONDS,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
    });
    return redirect;
  }

  const vendorId = request.method === "GET" || request.method === "HEAD" ? vendorPageId(pathname) : null;
  if (vendorId) {
    const { data, error } = await supabase.from("service_providers").select("id").eq("id", vendorId).maybeSingle();
    // On a query error (e.g. a malformed id) the page decides, as before.
    if (!data && !error) {
      const notFound = NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404, request: { headers: requestHeaders } });
      response.cookies.getAll().forEach((c) => notFound.cookies.set(c));
      notFound.headers.set("Content-Security-Policy", csp);
      return notFound;
    }
    // A visit from a vendor's Share profile link or QR code
    // (/vendor/<id>?src=share_*): remember it for this vendor's page only, so
    // a quote request sent after signing up is credited to it.
    const share = data ? shareSourceFromUrl(request.nextUrl) : null;
    if (share) {
      response.cookies.set(SHARE_SOURCE_COOKIE, share.source, {
        path: bookIntentPath(share.vendorId),
        maxAge: SHARE_SOURCE_MAX_AGE_SECONDS,
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
      });
    }
  }

  if ((request.method === "GET" || request.method === "HEAD") && isUnknownCategoryPage(pathname)) {
    const notFound = NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404, request: { headers: requestHeaders } });
    response.cookies.getAll().forEach((c) => notFound.cookies.set(c));
    notFound.headers.set("Content-Security-Policy", csp);
    return notFound;
  }

  if (!signedIn && (request.method === "GET" || request.method === "HEAD") && isAccountOnly(pathname)) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", pathname + search);
    const redirect = NextResponse.redirect(login, 307);
    // Keep any cookie changes from the session refresh (e.g. clearing an
    // expired session).
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  response.headers.set("Content-Security-Policy", csp);
  if (landing?.set) {
    response.cookies.set(LANDING_ARM_COOKIE, landing.arm, {
      path: "/",
      maxAge: LANDING_ARM_MAX_AGE_SECONDS,
      sameSite: "lax",
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
    });
  }
  if (setMode) {
    response.cookies.set(MODE_COOKIE, setMode, {
      path: "/",
      maxAge: MODE_MAX_AGE_SECONDS,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
    });
  }
  // The old evntly-tau.vercel.app address and preview deployments serve the
  // same pages as evntlyapp.com: keep them out of search results so they
  // don't compete with it. (They stay reachable — auth emails still link to
  // the legacy address.)
  if (isNonCanonicalHost(request.headers.get("host"))) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

/** A Supabase session cookie is present (sb-<project>-auth-token, possibly chunked). */
function hasSessionCookie(request: NextRequest) {
  return request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
}

const ACCOUNT_ONLY = ["/dashboard", "/messages", "/profile", "/saved", "/bookings", "/vendor-dashboard", "/admin"];

/** The listing id for a vendor profile page (/vendor/<id>), else null. */
function vendorPageId(pathname: string) {
  const match = pathname.match(/^\/vendor\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function isAccountOnly(pathname: string) {
  return ACCOUNT_ONLY.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw\\.js|calendar-feed|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
