import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// "Ask first, account after": a guest sends a quote request from the vendor
// page with a first name, email and a 6-digit code instead of the sign-up
// page. The REAL Supabase Auth client with only the network faked, so the
// tests see exactly what Supabase Auth receives.
type Call = { url: string; body: Record<string, unknown> | null };
const calls: Call[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let otpReply: { status: number; body: unknown } = { status: 200, body: {} };
let verifyReply: { status: number; body: unknown } = { status: 200, body: {} };
const now = () => new Date().toISOString();
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: "u1", aal: "aal1", amr: [{ method: "otp", timestamp: 1 }], exp: Math.floor(Date.now() / 1000) + 3600 }), "sig"].join(".");
const session = (user: Record<string, unknown>) => ({
  access_token: jwt,
  token_type: "bearer",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: "refresh",
  user: {
    id: "u1",
    aud: "authenticated",
    email: "sam@example.com",
    user_metadata: { role: "customer", full_name: "Sam", signup_via: "quote_code" },
    app_metadata: { provider: "email" },
    created_at: now(),
    email_confirmed_at: now(),
    ...user,
  },
});

const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  let body: Record<string, unknown> | null = null;
  try {
    body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  } catch {
    body = null;
  }
  calls.push({ url, body });
  if (url.includes("/auth/v1/otp")) return json(otpReply.body, otpReply.status);
  if (url.includes("/auth/v1/verify")) return json(verifyReply.body, verifyReply.status);
  if (url.includes("/auth/v1/user")) return json({ id: "u1", user_metadata: body?.data ?? {} });
  if (url.includes("/auth/v1/factors")) return json([]);
  return json({});
});
const auth = createClient("https://example.supabase.co", "anon-test-key", {
  auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  global: { fetch: fakeFetch as unknown as typeof fetch },
}).auth;

// The listing lookup (service_providers, readable by anyone when approved)
// and the account's own public.users row (its role).
let listing: { is_demo: boolean } | null = { is_demo: false };
let dbRole = "customer";
const listingQueries: string[] = [];
const client = {
  auth,
  from: (table: string) => {
    listingQueries.push(table);
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: table === "users" ? { role: dbRole } : listing, error: null }),
    };
    return chain;
  },
};

let rateLimitOk = true;
const limited: string[] = [];
let cookieJar: Record<string, string> = {};
const consents: unknown[][] = [];
const steps: { event: string; next: unknown; detail: string }[] = [];
const shareAccounts: unknown[][] = [];
const authCompleted: string[] = [];
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "https://evntlyapp.com" }),
  cookies: async () => ({ get: (n: string) => (cookieJar[n] ? { value: cookieJar[n] } : undefined), set: vi.fn() }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => null }));
const secured: string[] = [];
vi.mock("@/lib/quote-code-account", async (orig) => ({
  ...(await orig<typeof import("@/lib/quote-code-account")>()),
  secureQuoteCodeConfirmation: vi.fn(async (id: string) => (secured.push(id), true)),
}));
const limitOpts: { scope: string; failClosed?: boolean }[] = [];
vi.mock("@/lib/signup-consents", () => ({
  recordSignupConsents: vi.fn(async (...a: unknown[]) => {
    consents.push(a);
    return true;
  }),
}));
vi.mock("@/lib/funnel-events", () => ({ recordFunnelEvent: vi.fn(async () => {}) }));
vi.mock("@/lib/customer-attribution", async (orig) => ({
  ...(await orig<typeof import("@/lib/customer-attribution")>()),
  recordCustomerAccountStep: vi.fn(async (event: string, o: { next: unknown; detail: string }) => void steps.push({ event, next: o.next, detail: o.detail })),
}));
vi.mock("@/lib/share-funnel", () => ({ recordShareAccount: vi.fn(async (...a: unknown[]) => void shareAccounts.push(a)) }));
vi.mock("@/lib/vendor-journey/claim-funnel", () => ({ recordAuthCompleted: vi.fn(async (m: string) => void authCompleted.push(m)) }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async (scope: string, _id: string, opts?: { failClosed?: boolean }) => {
    limited.push(scope);
    limitOpts.push({ scope, failClosed: opts?.failClosed });
    return rateLimitOk;
  }),
  clientIp: vi.fn(async () => "1.2.3.4"),
  RATE_LIMIT_ERROR: "Too many attempts.",
}));

const { startGuestQuote, verifyGuestQuoteCode } = await import("@/lib/actions/guest-quote");
const { SAMPLE_LISTING_CONTACT_ERROR } = await import("@/lib/sample-listings");
const { EVENT_DATE_ERROR } = await import("@/lib/event-dates");

const VENDOR = "0b5f8a2e-6c1d-4e7f-9a3b-2c4d6e8f0a1b";
const inMonths = (n: number) => {
  const d = new Date();
  d.setMonth(d.getMonth() + n);
  return d.toISOString().slice(0, 10);
};
const draft = () => ({ eventDate: inMonths(3), eventType: "Wedding", location: "Bondi", estimatedGuests: 80, budgetRange: "$1,000–2,500", details: "" });
const contact = (o: Partial<{ firstName: string; email: string; agreedToTerms: boolean; marketingOptIn: boolean }> = {}) => ({
  firstName: "Sam",
  email: "sam@example.com",
  agreedToTerms: true,
  marketingOptIn: false,
  ...o,
});
const otpCall = () => calls.find((c) => c.url.includes("/auth/v1/otp"));

beforeEach(() => {
  calls.length = 0;
  secured.length = 0;
  limitOpts.length = 0;
  consents.length = 0;
  steps.length = 0;
  shareAccounts.length = 0;
  authCompleted.length = 0;
  limited.length = 0;
  listingQueries.length = 0;
  rateLimitOk = true;
  cookieJar = {};
  listing = { is_demo: false };
  dbRole = "customer";
  otpReply = { status: 200, body: {} };
  verifyReply = { status: 200, body: session({}) };
});

describe("startGuestQuote", () => {
  it("sends a code that makes a customer account if needed, without a name (the inbox isn't proved yet)", async () => {
    const res = await startGuestQuote(VENDOR, draft(), contact({ email: " Sam@Example.com ", firstName: " Sam " }));
    expect(res).toEqual({ codeSent: true });
    expect(otpCall()?.body).toMatchObject({
      email: "Sam@Example.com",
      create_user: true,
      data: { signup_via: "quote_code" },
    });
    // Anyone can start this for any address; a name set now would reach
    // vendors, and a role could land on someone's unconfirmed vendor account.
    expect((otpCall()?.body?.data as Record<string, unknown>).full_name).toBeUndefined();
    expect((otpCall()?.body?.data as Record<string, unknown>).role).toBeUndefined();
    // The email's link comes back to this vendor's form (?book=1); no name or email in it.
    const redirectTo = new URL(new URL(String(otpCall()?.url)).searchParams.get("redirect_to")!);
    expect(redirectTo.pathname).toBe("/auth/callback");
    expect(redirectTo.searchParams.get("flow")).toBe("quote");
    expect(redirectTo.searchParams.get("next")).toBe(`/vendor/${VENDOR}?book=1`);
    expect(redirectTo.toString()).not.toMatch(/sam/i);
  });

  it("keeps a Share profile visit and the customer post tag in the link", async () => {
    cookieJar = { evntly_share_src: "share_qr", evntly_cust_src: "facebook_group:c1" };
    await startGuestQuote(VENDOR, draft(), contact());
    const next = new URL(new URL(String(otpCall()?.url)).searchParams.get("redirect_to")!).searchParams.get("next");
    expect(next).toBe(`/vendor/${VENDOR}?book=1&src=share_qr`);
  });

  it("adds the post tag when there is no share visit", async () => {
    cookieJar = { evntly_cust_src: "facebook_group:c1" };
    await startGuestQuote(VENDOR, draft(), contact());
    const next = new URL(new URL(String(otpCall()?.url)).searchParams.get("redirect_to")!).searchParams.get("next");
    expect(next).toBe(`/vendor/${VENDOR}?book=1&src=facebook_group&utm_content=c1`);
  });

  it("checks the name, email and Terms before asking Supabase", async () => {
    const res = await startGuestQuote(VENDOR, draft(), contact({ firstName: " ", email: "not-an-email", agreedToTerms: false }));
    expect(res.fieldErrors?.firstName).toBeTruthy();
    expect(res.fieldErrors?.email).toBeTruthy();
    expect(res.fieldErrors?.agreedToTerms?.[0]).toMatch(/Terms/);
    expect(calls).toHaveLength(0);
  });

  it("refuses an over-long name and a non-boolean Terms value", async () => {
    const res = await startGuestQuote(VENDOR, draft(), { ...contact({ firstName: "x".repeat(41) }), agreedToTerms: "on" as unknown as boolean });
    expect(res.fieldErrors?.firstName).toBeTruthy();
    expect(res.fieldErrors?.agreedToTerms).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("validates the quote details like requestQuote (same date message)", async () => {
    expect((await startGuestQuote(VENDOR, { ...draft(), eventDate: "2001-01-01" }, contact())).error).toBe(EVENT_DATE_ERROR);
    expect((await startGuestQuote(VENDOR, { ...draft(), location: "" }, contact())).error).toBe("Check the quote details and try again.");
    expect((await startGuestQuote(VENDOR, null as never, contact())).error).toBe("Check the quote details and try again.");
    expect(calls).toHaveLength(0);
  });

  it("refuses a vendor id that isn't one", async () => {
    const res = await startGuestQuote("../admin", draft(), contact());
    expect(res.error).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("refuses sample listings and listings that can't be found", async () => {
    listing = { is_demo: true };
    expect((await startGuestQuote(VENDOR, draft(), contact())).error).toBe(SAMPLE_LISTING_CONTACT_ERROR);
    listing = null;
    expect((await startGuestQuote(VENDOR, draft(), contact())).error).toMatch(/isn't taking requests/);
    expect(otpCall()).toBeUndefined();
  });

  it("is rate limited per visitor and per address, before any email", async () => {
    rateLimitOk = false;
    expect((await startGuestQuote(VENDOR, draft(), contact())).error).toMatch(/Too many/);
    expect(limited).toEqual(expect.arrayContaining(["guestQuoteIp", "guestQuoteEmail"]));
    expect(otpCall()).toBeUndefined();
  });

  it("says when the address can't take email", async () => {
    otpReply = { status: 400, body: { error_code: "email_address_invalid", msg: "Email address is invalid" } };
    const res = await startGuestQuote(VENDOR, draft(), contact());
    expect(res.fieldErrors?.email?.[0]).toMatch(/can't send to that address/);
    expect(res.codeSent).toBeUndefined();
  });

  it("answers the same whether or not the address has an account, and reports only outages", async () => {
    otpReply = { status: 422, body: { error_code: "otp_disabled", msg: "Signups not allowed for otp" } };
    expect(await startGuestQuote(VENDOR, draft(), contact())).toEqual({ codeSent: true });
    otpReply = { status: 429, body: { error_code: "over_email_send_rate_limit", msg: "slow down" } };
    expect((await startGuestQuote(VENDOR, draft(), contact())).error).toMatch(/couldn't send/);
    otpReply = { status: 500, body: { msg: "boom" } };
    expect((await startGuestQuote(VENDOR, draft(), contact())).error).toMatch(/couldn't send/);
  });
});

describe("verifyGuestQuoteCode", () => {
  const verify = (o: Partial<{ email: string; code: string; firstName: string; marketingOptIn: boolean }> = {}) =>
    verifyGuestQuoteCode(VENDOR, o.email ?? "sam@example.com", o.code ?? "123 456", { firstName: o.firstName ?? "Sam", marketingOptIn: o.marketingOptIn ?? false });

  it("checks the code for that email and signs them in", async () => {
    const res = await verify();
    expect(calls.find((c) => c.url.includes("/auth/v1/verify"))?.body).toMatchObject({ email: "sam@example.com", token: "123456", type: "email" });
    expect(res).toMatchObject({ signedIn: true });
    expect(res.mfa).toBeFalsy();
  });

  it("records a new account's consents and sign-up steps, once", async () => {
    cookieJar = { evntly_share_src: "share_link" };
    const res = await verify({ marketingOptIn: true });
    expect(res).toMatchObject({ signedIn: true, newAccount: true });
    expect(consents).toEqual([["u1", "customer", true]]);
    expect(steps.map((s) => `${s.event}:${s.detail}`)).toEqual(["customer_account_created:email_code", "customer_email_confirmed:email_code"]);
    expect(steps[0].next).toBe(`/vendor/${VENDOR}?book=1&src=share_link`);
    expect(shareAccounts).toEqual([["u1", `/vendor/${VENDOR}?book=1&src=share_link`, "email"]]);
    expect(authCompleted).toEqual(["email_code"]);
    // Marked as recorded, so a second sign-in doesn't count it again, and
    // named with what they typed.
    const update = calls.find((c) => c.url.includes("/auth/v1/user") && c.body);
    expect(update?.body).toMatchObject({ data: { signup_recorded: true, full_name: "Sam" } });
  });

  it("replaces the password when the code confirms the address (someone may have set one without the inbox)", async () => {
    await verify();
    expect(secured).toEqual(["u1"]);
  });

  it("a returning account's password is left alone", async () => {
    verifyReply = {
      status: 200,
      body: session({ created_at: "2026-10-01T00:00:00Z", email_confirmed_at: "2026-10-01T00:05:00Z", user_metadata: { role: "customer" } }),
    };
    await verify();
    expect(secured).toEqual([]);
  });

  it("the per-address code limit refuses when the limiter fails", async () => {
    await verify();
    expect(limitOpts).toContainEqual({ scope: "emailCodeVerifyEmail", failClosed: true });
  });

  it("replaces a name someone set before the inbox was proved", async () => {
    verifyReply = { status: 200, body: session({ user_metadata: { role: "customer", full_name: "Squatter", signup_via: "quote_code" } }) };
    await verify({ firstName: "Sam" });
    const update = calls.find((c) => c.url.includes("/auth/v1/user") && c.body);
    expect(update?.body).toMatchObject({ data: { full_name: "Sam" } });
  });

  it("metadata replayed onto an old account isn't counted again", async () => {
    verifyReply = {
      status: 200,
      body: session({
        created_at: "2026-10-01T00:00:00Z",
        email_confirmed_at: "2026-10-01T00:05:00Z",
        user_metadata: { role: "customer", full_name: "Sam", signup_via: "quote_code", signup_recorded: false },
      }),
    };
    expect(await verify()).toMatchObject({ newAccount: false });
    expect(consents).toHaveLength(0);
    expect(steps).toHaveLength(0);
  });

  it("a vendor in public.users isn't counted as a customer, whatever its metadata says", async () => {
    dbRole = "vendor";
    expect(await verify()).toMatchObject({ signedIn: true, newAccount: false });
    expect(consents).toHaveLength(0);
    expect(steps).toHaveLength(0);
  });

  it("an existing account just signs in: no consents or sign-up steps", async () => {
    verifyReply = {
      status: 200,
      body: session({ created_at: "2026-10-01T00:00:00Z", email_confirmed_at: "2026-10-01T00:05:00Z", user_metadata: { role: "customer", full_name: "Sam Lee" } }),
    };
    const res = await verify({ marketingOptIn: true });
    expect(res).toMatchObject({ signedIn: true, newAccount: false });
    expect(consents).toHaveLength(0);
    expect(steps).toHaveLength(0);
    expect(shareAccounts).toHaveLength(0);
  });

  it("an account already recorded isn't counted again", async () => {
    verifyReply = { status: 200, body: session({ user_metadata: { role: "customer", full_name: "Sam", signup_via: "quote_code", signup_recorded: true } }) };
    expect(await verify()).toMatchObject({ newAccount: false });
    expect(consents).toHaveLength(0);
  });

  it("gives an existing account without a name the first name they typed", async () => {
    verifyReply = {
      status: 200,
      body: session({ created_at: "2026-10-01T00:00:00Z", email_confirmed_at: "2026-10-01T00:05:00Z", user_metadata: { role: "customer" } }),
    };
    await verify({ firstName: "Sam" });
    const update = calls.find((c) => c.url.includes("/auth/v1/user") && c.body);
    expect(update?.body).toMatchObject({ data: { full_name: "Sam" } });
  });

  it("says when the code is wrong or expired, and records nothing", async () => {
    verifyReply = { status: 403, body: { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" } };
    const res = await verify();
    expect(res.signedIn).toBeFalsy();
    expect(res.fieldErrors?.code?.[0]).toMatch(/didn't work or has expired/);
    expect(consents).toHaveLength(0);
  });

  it("checks the code's shape before asking Supabase", async () => {
    expect((await verify({ code: "12ab" })).fieldErrors?.code).toBeTruthy();
    expect((await verify({ email: "nope" })).fieldErrors?.email).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("is rate limited per visitor and per address", async () => {
    rateLimitOk = false;
    expect((await verify()).error).toMatch(/Too many/);
    expect(limited).toEqual(expect.arrayContaining(["emailCodeVerifyIp", "emailCodeVerifyEmail"]));
    expect(calls).toHaveLength(0);
  });

  it("flags accounts that still need their authenticator code", async () => {
    const spy = vi.spyOn(auth.mfa, "getAuthenticatorAssuranceLevel").mockResolvedValueOnce({
      data: { currentLevel: "aal1", nextLevel: "aal2", currentAuthenticationMethods: [] },
      error: null,
    } as never);
    expect(await verify()).toMatchObject({ signedIn: true, mfa: true });
    spy.mockRestore();
  });

  it("refuses a vendor id that isn't one", async () => {
    const res = await verifyGuestQuoteCode("nope", "sam@example.com", "123456", { marketingOptIn: false });
    expect(res.error).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});
