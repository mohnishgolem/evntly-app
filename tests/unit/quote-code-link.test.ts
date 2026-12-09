import { beforeEach, describe, expect, it, vi } from "vitest";

// The guest quote code's email also has a button (/auth/confirm → Continue).
// Signing in that way must do the same bookkeeping as typing the code:
// consents, account step and share attribution, once.
const helperCalls: { userId: string; next: unknown; marketing: boolean; firstName?: string; detail: string }[] = [];
vi.mock("@/lib/quote-code-account", () => ({
  recordQuoteCodeAccount: vi.fn(async (_s: unknown, user: { id: string }, o: { next: unknown; marketing: boolean; firstName?: string; detail: string }) => {
    helperCalls.push({ userId: user.id, ...o });
    return { isNew: true, recorded: true, role: "customer" };
  }),
  accountRole: vi.fn(async () => "customer"),
}));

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
vi.mock("@/lib/actions/legal", () => ({ recordSignupConsents: vi.fn(async () => true) }));
vi.mock("@/lib/funnel-events", () => ({ recordFunnelEvent: vi.fn(async () => {}) }));
vi.mock("@/lib/meta-capi", () => ({ recordVendorRegistration: vi.fn(async () => ({ sent: true })) }));
vi.mock("@/lib/customer-attribution", () => ({ recordCustomerAccountStep: vi.fn(async () => {}), customerTagFromCookie: vi.fn(async () => null) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), clientIp: vi.fn(async () => "1.2.3.4"), RATE_LIMIT_ERROR: "Too many attempts." }));

const { confirmEmailLinkDestination } = await import("@/lib/actions/auth");

const NEXT = "/vendor/0b5f8a2e-6c1d-4e7f-9a3b-2c4d6e8f0a1b?book=1";
const form = (type: string) => {
  const f = new FormData();
  f.set("token_hash", "pkce_abcdef123456");
  f.set("type", type);
  f.set("next", NEXT);
  return f;
};
const user = (role: string) => ({ id: "u1", created_at: new Date().toISOString(), email_confirmed_at: new Date().toISOString(), user_metadata: { role, signup_via: "quote_code" } });

beforeEach(() => {
  helperCalls.length = 0;
  verifyResult = { data: { user: user("customer"), session: {} }, error: null };
});

describe("the guest quote email's link", () => {
  it("records the quote-code account (no marketing choice is known here) and returns to the form", async () => {
    expect(await confirmEmailLinkDestination(form("email"))).toBe(NEXT);
    expect(helperCalls).toEqual([{ userId: "u1", next: NEXT, marketing: false, detail: "link" }]);
  });

  it("also covers a brand-new address (the Confirm signup email)", async () => {
    await confirmEmailLinkDestination(form("signup"));
    expect(helperCalls).toHaveLength(1);
  });

  it("a used or expired link records nothing", async () => {
    verifyResult = { data: { user: null, session: null }, error: { message: "expired" } };
    await confirmEmailLinkDestination(form("email"));
    expect(helperCalls).toHaveLength(0);
  });

  it("vendors and password resets are left alone", async () => {
    verifyResult = { data: { user: user("vendor"), session: {} }, error: null };
    await confirmEmailLinkDestination(form("email"));
    verifyResult = { data: { user: user("customer"), session: {} }, error: null };
    await confirmEmailLinkDestination(form("recovery"));
    expect(helperCalls).toHaveLength(0);
  });
});
