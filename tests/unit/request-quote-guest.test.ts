import { describe, expect, it, vi } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// "Ask first, account after": guests finish the quote form with a first
// name, email, the Terms and a 6-digit code, inside the sheet. Signed-in
// customers see the form exactly as before.
vi.mock("@/lib/actions/quotes", () => ({ requestQuote: vi.fn() }));
vi.mock("@/lib/actions/guest-quote", () => ({ startGuestQuote: vi.fn(), verifyGuestQuoteCode: vi.fn() }));

const { GuestContactForm, GuestCodeForm, QuoteSendActions, QuoteSentNote } = await import("@/components/guest-quote-send");
const { BookVendor } = await import("@/components/request-quote");
const { QUOTE_CODE_LENGTH } = await import("@/lib/guest-quote-flow");
const noop = () => {};

describe("guest contact step", () => {
  const props = {
    value: { firstName: "", email: "", agreedToTerms: false, marketingOptIn: false },
    onChange: noop,
    onSubmit: noop,
    pending: false,
  };

  it("asks for a first name, email, the Terms and the optional marketing choice", () => {
    const html = renderToStaticMarkup(h(GuestContactForm, props));
    expect(html).toContain("First name");
    expect(html).toMatch(/<input[^>]*type="email"/);
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/cancellation-refund-dispute-policy"');
    expect(html).toContain("I&#x27;m 18 or older");
    expect(html).toMatch(/[Mm]arketing|news|offers/);
    expect(html).toContain("Send request");
    expect(html).not.toMatch(/type="password"/i);
    expect(html).not.toMatch(/magic link/i);
  });

  it("can't be sent until the Terms are ticked", () => {
    expect(renderToStaticMarkup(h(GuestContactForm, props))).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Send request/);
    const ready = renderToStaticMarkup(h(GuestContactForm, { ...props, value: { firstName: "Sam", email: "sam@example.com", agreedToTerms: true, marketingOptIn: false } }));
    expect(ready).not.toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Send request/);
  });

  it("shows field errors from the server", () => {
    const html = renderToStaticMarkup(h(GuestContactForm, { ...props, fieldErrors: { agreedToTerms: ["Tick the box to agree to the Terms and continue"] } }));
    expect(html).toContain("Tick the box to agree to the Terms and continue");
  });
});

describe("guest code step", () => {
  const props = { email: "sam@example.com", code: "", onCodeChange: noop, onSubmit: noop, onResend: noop, onChangeEmail: noop, pending: false };

  it("says where the code went and takes it", () => {
    const html = renderToStaticMarkup(h(GuestCodeForm, props));
    expect(html).toContain("We&#x27;ve emailed a 6-digit code to");
    expect(html).toContain("sam@example.com");
    expect(html).toContain("Enter it to send your request.");
    expect(html).toMatch(/autocomplete="one-time-code"/i);
    expect(html).toContain("Send a new code");
    expect(html).toContain("Change email");
  });

  it("can't ask for a new code while a code is being checked", () => {
    const html = renderToStaticMarkup(h(GuestCodeForm, { ...props, code: "123456", pending: true }));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send a new code/);
  });

  it("the code length lives in one place (input, button and server check)", () => {
    expect(QUOTE_CODE_LENGTH).toBe(6);
    const short = renderToStaticMarkup(h(GuestCodeForm, { ...props, code: "1".repeat(QUOTE_CODE_LENGTH - 1) }));
    expect(short).toMatch(/<button type="submit"[^>]*disabled=""/);
    const full = renderToStaticMarkup(h(GuestCodeForm, { ...props, code: "1".repeat(QUOTE_CODE_LENGTH) }));
    expect(full).not.toMatch(/<button type="submit"[^>]*disabled=""/);
    expect(full).toContain(`placeholder="${"•".repeat(QUOTE_CODE_LENGTH)}"`);
  });

  it("shows a wrong-code message", () => {
    expect(renderToStaticMarkup(h(GuestCodeForm, { ...props, error: "That code didn't work or has expired." }))).toContain("That code didn");
  });
});

describe("send actions on the review step", () => {
  it("signed in: the same Send quote request button as before, no guest fields", () => {
    const html = renderToStaticMarkup(h(QuoteSendActions, { guest: false, pending: false, onSend: noop, guestSlot: h("p", null, "GUEST") }));
    expect(html).toContain("Send quote request");
    expect(html).not.toContain("GUEST");
    expect(html).not.toContain("First name");
  });

  it("guest: the guest fields instead of a sign-up button", () => {
    const html = renderToStaticMarkup(h(QuoteSendActions, { guest: true, pending: false, onSend: noop, guestSlot: h("p", null, "GUEST") }));
    expect(html).toContain("GUEST");
    expect(html).not.toContain("Send quote request");
    expect(html).not.toContain("Create free account");
  });
});

describe("the vendor page's quote button", () => {
  const base = { isOwnListing: false, isSample: false, vendorId: "0b5f8a2e-6c1d-4e7f-9a3b-2c4d6e8f0a1b", vendorName: "Studio", paymentsEnabled: false, hasTabBar: false };

  it("guests are told no password is needed, not sent to sign up", () => {
    const html = renderToStaticMarkup(h(BookVendor, { ...base, isAuthenticated: false }));
    expect(html).toContain("Request a quote");
    expect(html).toContain("No password needed.");
    expect(html).not.toContain("/signup");
  });

  it("signed-in customers see the same note as before", () => {
    const html = renderToStaticMarkup(h(BookVendor, { ...base, isAuthenticated: true }));
    expect(html).toContain("Free to request — you won&#x27;t be charged.");
  });
});

describe("sent note", () => {
  it("tells a new customer an account was made for them", () => {
    expect(renderToStaticMarkup(h(QuoteSentNote, { newAccount: true }))).toContain(
      "We&#x27;ve made you a free Evntly account with this email so you can see the vendor&#x27;s reply."
    );
  });
  it("says nothing for existing accounts", () => {
    expect(renderToStaticMarkup(h(QuoteSentNote, { newAccount: false }))).toBe("");
  });
});
