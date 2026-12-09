import type { QuoteRequestDraft } from "@/lib/actions/quotes";

// A guest's unsent quote details, kept in this browser while they confirm
// their email (or sign up). Only the event details the form asks for;
// dropped after a day or once sent.
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const draftKey = (vendorId: string) => `evntly_quote_draft:${vendorId}`;

export function saveQuoteDraft(vendorId: string, draft: QuoteRequestDraft) {
  try {
    localStorage.setItem(draftKey(vendorId), JSON.stringify({ at: Date.now(), draft }));
  } catch {
    // Private mode: they'll fill the form in again after signing in.
  }
}

export function readQuoteDraft(vendorId: string): QuoteRequestDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(draftKey(vendorId));
    if (!raw) return null;
    const { at, draft } = JSON.parse(raw) as { at: number; draft: QuoteRequestDraft };
    if (Date.now() - at > DRAFT_TTL_MS || !draft?.eventDate) return null;
    return draft;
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
