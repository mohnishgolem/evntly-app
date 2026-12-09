import { beforeEach, describe, expect, it, vi } from "vitest";

// The guest quote code's email also has a button (/auth/confirm → Continue).
// Signing in that way must do the same bookkeeping as typing the code:
// password replaced, consents, account step and share attribution, once.
// Only links from the quote code (flow=quote) are treated this way.
const helperCalls: { userId: string; next: unknown; marketing: boolean; firstName?: string; detail: string }[] = [];
vi.mock("@/lib/quote-code-account", () => ({
  recordQuoteCodeAccount: vi.fn(async (_s: unknown, user: { id: string }, o: { next: unknown; marketing: boolean; firstName?: string; detail: string }) => {
    helperCalls.push({ userId: user.id, ...o });
    return { isNew: true, recorded: true, role: "customer" };
  }),
  accountRole: vi.fn(async () => "customer"),
  QUOTE_CODE_FLOW: "quote",
  confirmedJustNow: (u: { email_confirmed_at?: string | null }) => !!u.email_confirmed_at && Date.now() - Date.parse(u.email_confirmed_at) < 2 * 60 * 1000,
  secureQuoteCodeConfirmation: vi.fn(async (id: string) => (secured.push(id), true)),
}));
const secured: string[] = [];

let verifyResult: { data: { user: unknown; session: unknown }; error: unknown };
const client = {
  auth: {
    verifyOtp: vi.fn(async () => verifyResult),
    updateUser: vi.fn(async () => ({ data: {}, error: null })),
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => null }));
vi.mock("@/lib/signup-consents", () => ({ recordSignupConsents: vi.fn(async () => true) }));
vi.mock("@/lib/funnel-events", () => ({ recordFunnelEvent: vi.fn(async () => {}) }));
vi.mock("@/lib/meta-capi", () => ({ recordVendorRegistration: vi.fn(async () => ({ sent: true })) }));
vi.mock("@/lib/customer-attribution", () => ({ recordCustomerAccountStep: vi.fn(async () => {}), customerTagFromCookie: vi.fn(async () => null) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), clientIp: vi.fn(async () => "1.2.3.4"), RATE_LIMIT_ERROR: "Too many attempts." }));

const { confirmEmailLinkDestination } = await import("@/lib/actions/auth");

const NEXT = "/vendor/0b5f8a2e-6c1d-4e7f-9a3b-2c4d6e8f0a1b?book=1";
const form = (type: string, flow: string | null = "quote") => {
  const f = new FormData();
  f.set("token_hash", "pkce_abcdef123456");
  f.set("type", type);
  // The /auth/confirm page posts the next and flow it read from the link.
  f.set("next", NEXT);
  if (flow) f.set("flow", flow);
  return f;
};
const user = (role: string, confirmedAt = new Date().toISOString()) => ({
  id: "u1",
  created_at: new Date().toISOString(),
  email_confirmed_at: confirmedAt,
  user_metadata: { role, signup_via: "quote_code" },
});

beforeEach(() => {
  helperCalls.length = 0;
  secured.length = 0;
  verifyResult = { data: { user: user("customer"), session: {} }, error: null };
});

describe("the guest quote email's link", () => {
  it("replaces the password, records the quote-code account and returns to the form", async () => {
    expect(await confirmEmailLinkDestination(form("email"))).toBe(NEXT);
    expect(secured).toEqual(["u1"]);
    expect(helperCalls).toEqual([{ userId: "u1", next: NEXT, marketing: false, detail: "link" }]);
  });

  it("also covers a brand-new address (the Confirm signup email)", async () => {
    await confirmEmailLinkDestination(form("signup"));
    expect(helperCalls).toHaveLength(1);
    expect(secured).toHaveLength(1);
  });

  it("an unconfirmed vendor account someone confirms with the quote code also gets a new password", async () => {
    verifyResult = { data: { user: user("vendor"), session: {} }, error: null };
    await confirmEmailLinkDestination(form("signup"));
    expect(secured).toEqual(["u1"]);
  });

  it("a used or expired link records nothing", async () => {
    verifyResult = { data: { user: null, session: null }, error: { message: "expired" } };
    await confirmEmailLinkDestination(form("email"));
    expect(helperCalls).toHaveLength(0);
    expect(secured).toHaveLength(0);
  });

  it("other sign-up and sign-in links, password resets and returning sign-ins are left alone", async () => {
    await confirmEmailLinkDestination(form("signup", "signup"));
    await confirmEmailLinkDestination(form("email", "email"));
    await confirmEmailLinkDestination(form("email", null));
    await confirmEmailLinkDestination(form("recovery"));
    verifyResult = { data: { user: user("customer", "2026-10-01T00:00:00Z"), session: {} }, error: null };
    await confirmEmailLinkDestination(form("email"));
    expect(helperCalls).toHaveLength(0);
    expect(secured).toHaveLength(0);
  });
});
