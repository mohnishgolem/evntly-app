import "server-only";

// Seeded sample listings (service_providers.is_demo) are not real
// businesses. They are HIDDEN BY DEFAULT (Dec 2026): out of home, explore,
// the Sydney category pages, the map, bundles, "similar vendors" and the
// planner's vendor suggestions, and their profiles 404 for everyone except
// admins (so they can still be shown in a product demo, with the Sample
// listing badge). They never count as vendors anywhere (sitemap, founding
// counts, acquisition reports) and can't take quote requests or messages.
//
// SHOW_SAMPLE_LISTINGS=true brings them back into discovery, for local
// development, the e2e mock stack and staging fixtures only. The legacy
// HIDE_SAMPLE_LISTINGS=true still hides them (now the default anyway).
// Nothing is deleted.
export function sampleListingsHidden(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.HIDE_SAMPLE_LISTINGS === "true") return true;
  return env.SHOW_SAMPLE_LISTINGS !== "true";
}

// Sample listings have no owner, so a quote request or message to one is
// never answered. Refused whether or not they're hidden.
export const SAMPLE_LISTING_CONTACT_ERROR =
  "This is a sample listing, not a real business, so it can't take quote requests or messages.";
