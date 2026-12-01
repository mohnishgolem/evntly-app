// One Evntly account can plan events and run a business. People with a
// business account switch between two modes, Airbnb-style:
//   planning — their own events, quotes and bookings as a customer
//   business — their listing, leads and bookings as a vendor
//
// The mode is PRESENTATION ONLY: it picks which navigation, tab bar and
// sidebar to show. It grants nothing. Every page and action still checks
// ownership and RLS itself (requireVendor = owns a listing; events by
// organiser; admin = admin role + MFA), so a hand-edited cookie can't open
// anything. Admins never switch.
//
// The mode follows where you go: opening the business area
// (/vendor-dashboard) selects business; opening the planning area
// (/dashboard, /plan, /saved) selects planning. Shared pages (home,
// explore, messages, profile, settings, a booking) keep the last mode.
// The proxy sets it before the page renders (see proxy.ts).

export const MODE_COOKIE = "evntly_mode";
export const MODE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export type AccountMode = "planning" | "business";

export function parseMode(value: string | null | undefined): AccountMode | null {
  return value === "planning" || value === "business" ? value : null;
}

const BUSINESS_AREA = ["/vendor-dashboard"];
const PLANNING_AREA = ["/dashboard", "/plan", "/saved"];
// Shared account pages under the planning prefixes that vendors use too.
const SHARED = ["/dashboard/settings"];

const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The mode a page selects, or null for shared pages that keep the current one. */
export function modeForPath(pathname: string): AccountMode | null {
  if (SHARED.some((p) => under(pathname, p))) return null;
  if (BUSINESS_AREA.some((p) => under(pathname, p))) return "business";
  if (PLANNING_AREA.some((p) => under(pathname, p))) return "planning";
  return null;
}

/** Only business accounts have two modes; customers and admins have one. */
export function canSwitchMode(profileRole: string | null | undefined): boolean {
  return profileRole === "vendor";
}

/** Where each "Switch to …" link goes (opening it selects the mode). */
export const SWITCH_TARGET: Record<AccountMode, { href: string; label: string }> = {
  planning: { href: "/dashboard", label: "Switch to planning" },
  business: { href: "/vendor-dashboard", label: "Switch to business" },
};
