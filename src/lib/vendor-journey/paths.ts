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
