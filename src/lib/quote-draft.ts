import type { QuoteRequestDraft } from "@/lib/actions/quotes";

// A guest's unsent quote details, kept in this browser while they confirm
// their email (or sign up). Only the event details the form asks for; removed
// after a day or once sent. A draft saved by the guest code flow carries a
// hash of the address it's for (never the address), so on a shared device
// it only comes back for that account.
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const draftKey = (vendorId: string) => `evntly_quote_draft:${vendorId}`;

/** What a guest typed besides the event: used if they sign in with the email's button instead of the code. */
export type QuoteDraftContact = { firstName?: string; marketingOptIn?: boolean };

type Stored = { at: number; draft: QuoteRequestDraft; who?: string; contact?: QuoteDraftContact };

/** sha256 (hex) of the trimmed, lowercased address. Same result in the browser and on the server. */
export async function emailHash(email: string): Promise<string> {
  const bytes = new TextEncoder().encode(email.trim().toLowerCase());
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function saveQuoteDraft(vendorId: string, draft: QuoteRequestDraft, email?: string, contact?: QuoteDraftContact) {
  try {
    const stored: Stored = {
      at: Date.now(),
      draft,
      ...(email ? { who: await emailHash(email) } : {}),
      ...(email && contact ? { contact: { firstName: contact.firstName?.trim() || undefined, marketingOptIn: contact.marketingOptIn === true } } : {}),
    };
    localStorage.setItem(draftKey(vendorId), JSON.stringify(stored));
  } catch {
    // Private mode: they'll fill the form in again after signing in.
  }
}

/**
 * The saved draft for this vendor, for the signed-in viewer (`viewerHash`:
 * emailHash of their address). A draft tied to another address isn't shown;
 * stale or unreadable ones are removed.
 */
export function readQuoteDraft(vendorId: string, viewerHash: string | null | undefined): QuoteRequestDraft | null {
  return readStoredDraft(vendorId, viewerHash)?.draft ?? null;
}

/** The name and marketing choice saved with this viewer's draft (only a draft tied to their address has them). */
export function readQuoteDraftContact(vendorId: string, viewerHash: string | null | undefined): QuoteDraftContact | null {
  const stored = readStoredDraft(vendorId, viewerHash);
  return stored?.who && stored.contact ? stored.contact : null;
}

function readStoredDraft(vendorId: string, viewerHash: string | null | undefined): Stored | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(draftKey(vendorId));
    if (!raw) return null;
    let stored: Stored | null = null;
    try {
      stored = JSON.parse(raw) as Stored;
    } catch {
      stored = null;
    }
    if (!stored || typeof stored.at !== "number" || Date.now() - stored.at > DRAFT_TTL_MS || !stored.draft?.eventDate) {
      clearQuoteDraft(vendorId);
      return null;
    }
    if (stored.who && stored.who !== viewerHash) return null;
    return stored;
  } catch {
    return null;
  }
}

export function clearQuoteDraft(vendorId: string) {
  try {
    localStorage.removeItem(draftKey(vendorId));
  } catch {
    // Nothing to clear.
  }
}
