import { CANONICAL_HOST } from "@/lib/canonical-host";

// Next.js's message when a Server Action's Origin isn't the site's own host.
const REJECTED_ACTION = "Invalid Server Actions request.";

/**
 * True when Next.js refused a Server Action because it came from an address
 * that never serves our pages: another site, or www.evntlyapp.com, which only
 * redirects. That's the CSRF check working on a bot, not a fault to email the
 * admins about; Vercel's runtime logs still have it.
 *
 * Our own hosts, and a missing, "null" or unreadable Origin, return false:
 * those could be a real visitor's form failing, so they must still alert.
 */
export function isForeignActionRejection(message: string, origin: string | string[] | undefined) {
  if (message !== REJECTED_ACTION || typeof origin !== "string") return false;
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return false;
  }
  return host !== CANONICAL_HOST && host !== "localhost" && !host.endsWith(".vercel.app");
}
