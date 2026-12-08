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
 * to start; nothing asked twice). Off unless SINGLE_VENDOR_ENTRY=on; off
 * keeps the old sign-up form and 5-step listing form.
 */
export function singleVendorEntry(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SINGLE_VENDOR_ENTRY === "on";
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

/**
 * Save the listing before asking for the ABN (it moves to the finish page).
 * OFF unless CLAIM_SAVE_BEFORE_ABN=on: switch it on only after migration
 * 20261203090000 (agreement gate on submit and approval) is applied. The
 * ABN itself is optional since 20261219090000; this flag now only decides
 * where the (optional) ABN field is shown.
 */
export function claimSaveBeforeAbn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAIM_SAVE_BEFORE_ABN === "on";
}

/** "jo@studio.com.au" → "j***@studio.com.au": first letter and domain only, never the address. */
export function maskEmail(email: string | null | undefined): string | null {
  const e = (email ?? "").trim();
  const at = e.lastIndexOf("@");
  if (at < 1 || at === e.length - 1) return null;
  return `${e[0]}***@${e.slice(at + 1)}`;
}

/**
 * The masked email a prepared listing is tied to, shown only on the save
 * page to a link holder already signed in with a non-matching verified
 * email (the caller's situation), and only when the owner gave us that
 * email themselves (email_source 'owner_provided'). Never for a published
 * email, never on the public claim page or in metadata.
 */
export function lockedEmailHint(row: { origin: string; email: string | null; email_source?: string | null } | null): string | null {
  if (!row || row.origin !== "assisted" || row.email_source !== "owner_provided") return null;
  return maskEmail(row.email);
}

/**
 * The three-screen claim (claim link: "Looks right: save it as mine" straight
 * to sign-in; step indicator). Off unless CLAIM_THREE_SCREENS=on, which needs
 * PASSWORDLESS_VENDOR_SIGNIN=on too (otherwise "save it" falls back to the
 * builder review). Off keeps the single "Review and edit my listing" button.
 */
export function claimThreeScreens(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAIM_THREE_SCREENS === "on";
}

/**
 * Claim-first (Sai, 1 Dec 2026): claim on the claim page itself with one
 * consent tick and an emailed code; the listing saves on its own once the
 * code is right. Needs PASSWORDLESS_VENDOR_SIGNIN and CLAIM_SAVE_BEFORE_ABN
 * too (it never asks for the ABN before saving). Off unless CLAIM_FIRST=on.
 */
export function claimFirst(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.CLAIM_FIRST === "on" || env.CLAIM_FIRST === "pilot") && passwordlessVendorSignIn(env) && claimSaveBeforeAbn(env);
}

/** The campaign tag that puts an invitation in the claim-first pilot (admin tool). */
export const CLAIM_FIRST_PILOT = "claim-first-pilot";

/**
 * Does THIS invitation get the claim-first journey? CLAIM_FIRST=on: every
 * invitation. CLAIM_FIRST=pilot: only those tagged for the pilot; everyone
 * else keeps today's journey until Sai has reviewed the pilot.
 */
export function claimFirstFor(row: { campaign?: string | null }, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!claimFirst(env)) return false;
  return env.CLAIM_FIRST === "on" || row.campaign === CLAIM_FIRST_PILOT;
}
