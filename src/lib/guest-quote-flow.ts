import type { ActionState, QuoteRequestDraft } from "@/lib/actions/quotes";
import type { GuestContact, GuestQuoteState } from "@/lib/actions/guest-quote";

// The quote form's guest steps ("ask first, account after"), kept out of the
// component so they can be tested without a browser. The server actions and
// the draft store are passed in.

export type GuestQuoteDeps = {
  startGuestQuote: (vendorId: string, draft: QuoteRequestDraft, contact: GuestContact) => Promise<GuestQuoteState>;
  verifyGuestQuoteCode: (vendorId: string, email: string, code: string, opts: { firstName?: string; marketingOptIn?: boolean }) => Promise<GuestQuoteState>;
  requestQuote: (vendorId: string, draft: QuoteRequestDraft, eventId?: string) => Promise<ActionState>;
  /** Tied to the address, so on a shared device only that account gets it back. */
  saveDraft: (vendorId: string, draft: QuoteRequestDraft, email: string, contact: { firstName: string; marketingOptIn: boolean }) => void | Promise<void>;
  clearDraft: (vendorId: string) => void;
};

export type GuestFieldErrors = GuestQuoteState["fieldErrors"];
export type SendCodeResult = { ok: true } | { ok: false; error?: string; fieldErrors?: GuestFieldErrors };
export type ConfirmResult =
  | { kind: "sent"; newAccount: boolean }
  | { kind: "mfa" }
  /** The code wasn't accepted: stay on the code step. */
  | { kind: "code-error"; error: string }
  /** Signed in, but the request itself didn't go: show it on the review step. */
  | { kind: "send-error"; error: string };

/**
 * Digits in the emailed code: Supabase Auth's "Email OTP length". The code
 * input, its auto-send and the server's check all use this.
 */
export const QUOTE_CODE_LENGTH = 6;

const OFFLINE ="Something went wrong. Check your connection and try again.";
export const GUEST_TERMS_ERROR = "Tick the box to agree to the Terms and continue";

/** Save the draft in this browser, then email a code. */
export async function sendGuestCode(deps: GuestQuoteDeps, vendorId: string, draft: QuoteRequestDraft, contact: GuestContact): Promise<SendCodeResult> {
  if (!contact.agreedToTerms) return { ok: false, fieldErrors: { agreedToTerms: [GUEST_TERMS_ERROR] } };
  // Saved first, so nothing is lost if they leave to find the email.
  try {
    await deps.saveDraft(vendorId, draft, contact.email.trim(), { firstName: contact.firstName.trim(), marketingOptIn: contact.marketingOptIn === true });
  } catch {
    // Keeping a copy is a convenience; sending still works without it.
  }
  try {
    const res = await deps.startGuestQuote(vendorId, draft, contact);
    if (res.codeSent) return { ok: true };
    return { ok: false, error: res.error, fieldErrors: res.fieldErrors };
  } catch {
    return { ok: false, error: OFFLINE };
  }
}

/** Check the code (signing this browser in), then send the request as that account. */
export async function confirmGuestCode(
  deps: GuestQuoteDeps,
  input: { vendorId: string; draft: QuoteRequestDraft; eventId?: string; email: string; code: string; contact: GuestContact }
): Promise<ConfirmResult> {
  let verified: GuestQuoteState;
  try {
    verified = await deps.verifyGuestQuoteCode(input.vendorId, input.email, input.code, {
      firstName: input.contact.firstName,
      marketingOptIn: input.contact.marketingOptIn === true,
    });
  } catch {
    return { kind: "code-error", error: OFFLINE };
  }
  if (!verified.signedIn) {
    const fe = verified.fieldErrors;
    return { kind: "code-error", error: fe?.code?.[0] ?? fe?.email?.[0] ?? verified.error ?? OFFLINE };
  }
  if (verified.mfa) return { kind: "mfa" };

  try {
    const res = await deps.requestQuote(input.vendorId, input.draft, input.eventId);
    if (res?.error) return { kind: "send-error", error: res.error };
  } catch {
    return { kind: "send-error", error: "Something went wrong sending your request. Check your connection and try again." };
  }
  deps.clearDraft(input.vendorId);
  return { kind: "sent", newAccount: verified.newAccount === true };
}
