import "server-only";
import { headers } from "next/headers";
import { LEGACY_SITE_URL, SITE_URL } from "@/lib/config";

/**
 * Origin for links Supabase emails or redirects to (OAuth callback, password
 * reset, sign-in codes). Taken from the request only when it's one of ours —
 * never echo an arbitrary Origin/Host into a link that lands in someone's inbox.
 */
export async function appOrigin() {
  const origin = (await headers()).get("origin");
  const trusted = new Set(
    [
      SITE_URL,
      LEGACY_SITE_URL,
      "http://localhost:3000",
      process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`,
      process.env.VERCEL_BRANCH_URL && `https://${process.env.VERCEL_BRANCH_URL}`,
    ].filter(Boolean)
  );
  return origin && trusted.has(origin) ? origin : SITE_URL;
}
