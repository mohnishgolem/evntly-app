import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmGuestCode, sendGuestCode, type GuestQuoteDeps } from "@/lib/guest-quote-flow";

// The quote form's guest steps, without a browser: what is saved, which
// server action runs, and what the sheet shows next.
const VENDOR = "0b5f8a2e-6c1d-4e7f-9a3b-2c4d6e8f0a1b";
const draft = { eventDate: "2027-03-06", eventType: "Wedding", location: "Bondi", estimatedGuests: 80, budgetRange: "$1,000–2,500", details: "" };
const contact = { firstName: "Sam", email: "sam@example.com", agreedToTerms: true, marketingOptIn: true };

type Mocked = { [K in keyof GuestQuoteDeps]: ReturnType<typeof vi.fn> & GuestQuoteDeps[K] };
let deps: Mocked;
beforeEach(() => {
  deps = {
    startGuestQuote: vi.fn(async () => ({ codeSent: true })),
    verifyGuestQuoteCode: vi.fn(async () => ({ signedIn: true, newAccount: true })),
    requestQuote: vi.fn(async () => ({ success: true, quoteId: "q1" })),
    saveDraft: vi.fn(),
    clearDraft: vi.fn(),
  } as never;
});

describe("sendGuestCode", () => {
  it("saves the draft first, then asks for a code", async () => {
    const order: string[] = [];
    deps.saveDraft.mockImplementation(() => void order.push("save"));
    deps.startGuestQuote.mockImplementation(async () => {
      order.push("start");
      return { codeSent: true };
    });
    expect(await sendGuestCode(deps, VENDOR, draft, contact)).toEqual({ ok: true });
    expect(order).toEqual(["save", "start"]);
    // Tied to the address, so only that account gets it back.
    expect(deps.saveDraft).toHaveBeenCalledWith(VENDOR, draft, "sam@example.com", expect.objectContaining({ firstName: expect.any(String) }));
    expect(deps.startGuestQuote).toHaveBeenCalledWith(VENDOR, draft, contact);
  });

  it("refuses without the Terms, without calling the server", async () => {
    const res = await sendGuestCode(deps, VENDOR, draft, { ...contact, agreedToTerms: false });
    expect(res).toMatchObject({ ok: false, fieldErrors: { agreedToTerms: [expect.stringMatching(/Terms/)] } });
    expect(deps.startGuestQuote).not.toHaveBeenCalled();
  });

  it("passes the server's errors back to the form", async () => {
    deps.startGuestQuote.mockResolvedValueOnce({ fieldErrors: { email: ["We can't send to that address."] } });
    expect(await sendGuestCode(deps, VENDOR, draft, contact)).toEqual({ ok: false, fieldErrors: { email: ["We can't send to that address."] } });
  });

  it("survives a dropped connection", async () => {
    deps.startGuestQuote.mockRejectedValueOnce(new Error("offline"));
    expect(await sendGuestCode(deps, VENDOR, draft, contact)).toMatchObject({ ok: false, error: expect.stringMatching(/connection/) });
  });
});

describe("confirmGuestCode", () => {
  const confirm = () => confirmGuestCode(deps, { vendorId: VENDOR, draft, eventId: undefined, email: contact.email, code: "123456", contact });

  it("checks the code, then sends the saved request signed in and clears the draft", async () => {
    expect(await confirm()).toEqual({ kind: "sent", newAccount: true });
    expect(deps.verifyGuestQuoteCode).toHaveBeenCalledWith(VENDOR, "sam@example.com", "123456", { firstName: "Sam", marketingOptIn: true });
    expect(deps.requestQuote).toHaveBeenCalledWith(VENDOR, draft, undefined);
    expect(deps.clearDraft).toHaveBeenCalledWith(VENDOR);
  });

  it("a wrong code stays on the code step and sends nothing", async () => {
    deps.verifyGuestQuoteCode.mockResolvedValueOnce({ fieldErrors: { code: ["That code didn't work or has expired."] } });
    expect(await confirm()).toEqual({ kind: "code-error", error: "That code didn't work or has expired." });
    expect(deps.requestQuote).not.toHaveBeenCalled();
    expect(deps.clearDraft).not.toHaveBeenCalled();
  });

  it("an authenticator account goes to the second step, keeping the draft", async () => {
    deps.verifyGuestQuoteCode.mockResolvedValueOnce({ signedIn: true, mfa: true });
    expect(await confirm()).toEqual({ kind: "mfa" });
    expect(deps.requestQuote).not.toHaveBeenCalled();
    expect(deps.clearDraft).not.toHaveBeenCalled();
  });

  it("signed in but the request failed: show it on the review step, keep the draft", async () => {
    deps.requestQuote.mockResolvedValueOnce({ error: "You've already sent this vendor a request for that date." });
    expect(await confirm()).toEqual({ kind: "send-error", error: "You've already sent this vendor a request for that date." });
    expect(deps.clearDraft).not.toHaveBeenCalled();
  });

  it("survives a dropped connection", async () => {
    deps.verifyGuestQuoteCode.mockRejectedValueOnce(new Error("offline"));
    expect(await confirm()).toMatchObject({ kind: "code-error", error: expect.stringMatching(/connection/) });
  });
});
