// Paths of the vendor listing journey (/become-a-vendor/...). A vendor who
// signs up or in from there goes back there, like founding-vendor sign-ups
// go back to their claim page; everyone else lands on /vendor-signup.
// Pure: also used by the OAuth callback route and unit tests.

export const JOURNEY_PREFIX = "/become-a-vendor/";

export function isVendorJourneyPath(path: string | null | undefined): boolean {
  return !!path && path.startsWith(JOURNEY_PREFIX) && !path.startsWith(`${JOURNEY_PREFIX}claim/`) && !path.startsWith(`${JOURNEY_PREFIX}resume/`);
}

/**
 * Passwordless sign-in for the listing journey. Off unless
 * PASSWORDLESS_VENDOR_SIGNIN=on (Supabase's Magic link email template must
 * show the code first); off keeps the password sign-up form.
 */
export function passwordlessVendorSignIn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PASSWORDLESS_VENDOR_SIGNIN === "on";
}

/**
 * One way in for vendors: /vendor-signup, the vendor sign-up form and the
 * founding claim CTAs all lead to the listing builder (no account needed
 * to start; nothing asked twice). On unless SINGLE_VENDOR_ENTRY=off, which
 * restores the old sign-up form and 5-step listing form.
 */
export function singleVendorEntry(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SINGLE_VENDOR_ENTRY !== "off";
}

export const BUILDER_PATH = "/become-a-vendor/start";
const TAG_KEYS = ["src", "ref", "utm_source", "utm_medium", "utm_content", "utm_campaign"] as const;
const TAG_VALUE = /^[A-Za-z0-9_.-]{1,40}$/;

type Params = Record<string, string | string[] | undefined> | URLSearchParams;

/**
 * The builder, keeping only the link tags that credit where the vendor came
 * from (read by <SourceCookie> on the builder page). Anything else, and any
 * value that isn't a plain tag, is dropped.
 */
export function builderPath(params?: Params | null): string {
  const out = new URLSearchParams();
  const get = (k: string) => {
    if (!params) return undefined;
    const v = params instanceof URLSearchParams ? params.get(k) : params[k];
    return Array.isArray(v) ? v[0] : (v ?? undefined);
  };
  for (const key of TAG_KEYS) {
    const value = get(key);
    if (value && TAG_VALUE.test(value)) out.set(key, value);
  }
  return out.size ? `${BUILDER_PATH}?${out}` : BUILDER_PATH;
}

/** The link tags inside a `next` path (e.g. /founding-vendors/claim?src=meta_ads). */
export function tagsFromNext(next: string | null | undefined): URLSearchParams | null {
  if (!next) return null;
  try {
    return new URL(next, "https://evntly.invalid").searchParams;
  } catch {
    return null;
  }
}
