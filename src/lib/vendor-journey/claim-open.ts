import "server-only";
import { recordFunnelEvent } from "@/lib/funnel-events";
import { draftByToken, draftsDb, logDraftEvent, setDraftCookie, type StoredDraft } from "@/lib/vendor-journey/server";

/**
 * The owner pressed a button on their claim link: record the first open
 * (claim_opened_at + audit event), put the prepared draft on this browser
 * and count the funnel step. Null when the link isn't a usable prepared
 * draft (or a vendor's own draft with an admin-issued claim link, #110). Shared by openClaimLink (→ builder) and confirmClaimLink (→ sign in),
 * so both keep the same bookkeeping.
 */
export async function markClaimLinkOpened(token: string): Promise<StoredDraft | null> {
  const found = await draftByToken(token);
  // Prepared drafts, and (since #110) a vendor's own draft an admin issued a claim link for.
  if (!found || (found.row.origin !== "assisted" && found.row.origin !== "self")) return null;
  const db = draftsDb();
  if (db && !found.row.claim_opened_at) {
    await db.from("vendor_listing_drafts").update({ claim_opened_at: new Date().toISOString() }).eq("id", found.row.id);
  }
  if (!found.row.claim_opened_at) await logDraftEvent(found.row.id, "link_opened", null);
  await setDraftCookie(token);
  await recordFunnelEvent("claim_link_opened", { source: null });
  return found;
}
