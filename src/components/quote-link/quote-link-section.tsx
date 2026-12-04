import "server-only";
import { createClient } from "@/lib/supabase/server";
import { ELIGIBILITY_MESSAGE, canSendQuoteLinks, quoteLinksMode } from "@/lib/quote-links";
import { isQuoteLinkPilot, quoteLinksForVendor } from "@/lib/data/quote-links";
import { QuoteLinkPanel, type QuoteLinkListItem } from "@/components/quote-link/quote-link-panel";

/**
 * Quotes page: "Send a quote to your own enquiry" and the vendor's links.
 * Hidden (and no quote-link table is read) while QUOTE_LINKS is off.
 */
export async function QuoteLinkSection() {
  const mode = quoteLinksMode();
  if (mode === "off") return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_service_providers").select("id, name, status, is_demo");
  const listings = (data ?? []) as { id: string; name: string; status: string | null; is_demo: boolean | null }[];
  if (listings.length === 0) return null;

  const checks = await Promise.all(
    listings.map(async (l) => ({ l, eligible: canSendQuoteLinks(mode, l, mode === "pilot" ? await isQuoteLinkPilot(l.id) : false) }))
  );
  // In the pilot, listings that aren't in it don't see the feature at all.
  if (mode === "pilot" && checks.every((c) => !c.eligible.ok && c.eligible.reason === "not_pilot")) return null;
  const allowed = checks.filter((c) => c.eligible.ok).map((c) => ({ id: c.l.id, name: c.l.name }));
  const firstBlock = checks.find((c) => !c.eligible.ok)?.eligible;
  const blockedReason = allowed.length === 0 && firstBlock && !firstBlock.ok ? ELIGIBILITY_MESSAGE[firstBlock.reason] : null;

  const links: QuoteLinkListItem[] = (await quoteLinksForVendor(listings.map((l) => l.id))).map((l) => ({
    id: l.id,
    customer_first_name: l.customer_first_name,
    event_type: l.event_type,
    event_date: l.event_date,
    quoted_amount: Number(l.quoted_amount),
    first_viewed_at: l.first_viewed_at,
    created_at: l.created_at,
    display: l.display,
  }));

  return <QuoteLinkPanel listings={allowed} links={links} blockedReason={blockedReason} />;
}
