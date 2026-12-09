import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// A customer who arrived from a Facebook group post (evntly_cust_src cookie)
// creates an account: the account and the confirmed email are recorded with
// that post's tag, and the confirmation link carries the tag in its return
// path so a confirmation opened in another browser is still credited.
// REAL supabase-js client, only the network faked.

const USER_ID = "11111111-1111-4111-8111-111111111111";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const user = (role: string) => ({
  id: USER_ID,
  aud: "authenticated",
  email: "customer@example.invalid",
  user_metadata: { role },
  app_metadata: { provider: "email" },
  identities: [{}],
  created_at: new Date().toISOString(),
  email_confirmed_at: new Date().toISOString(),
});
let role = "customer";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = () =>
  `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER_ID, email: "customer@example.invalid", role: "authenticated", aal: "aal1", amr: [{ method: "password" }], exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
const session = () => ({ access_token: jwt(), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "refresh", user: user(role) });
const signupUrls: string[] = [];
const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/auth/v1/signup")) {
    signupUrls.push(url);
    return json(user(role));
  }
  if (url.includes("/auth/v1/verify")) return json(session());
  if (url.includes("/auth/v1/token")) return json(session());
  return json({});
});
const client = createClient("https://example.supabase.co", "anon-test-key", {
  auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  global: { fetch: fakeFetch as unknown as typeof fetch },
});

let cookieValue: string | undefined;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { path });
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name === "evntly_cust_src" && cookieValue ? { name, value: cookieValue } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/signup-consents", () => ({ recordSignupConsents: vi.fn() }));
const events: unknown[][] = [];
vi.mock("@/lib/funnel-events", () => ({ recordFunnelEvent: vi.fn(async (...a: unknown[]) => void events.push(a)) }));
vi.mock("@/lib/meta-capi", () => ({ recordVendorRegistration: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), clientIp: vi.fn(async () => "1.2.3.4"), RATE_LIMIT_ERROR: "Too many attempts." }));
vi.mock("@/lib/share-funnel", () => ({ recordShareAccount: vi.fn() }));

const { signup, verifySignupCode, confirmEmailLink } = await import("@/lib/actions/auth");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const swallow = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch {
    // redirect()
  }
};
const customerEvents = () => events.filter(([e]) => String(e).startsWith("customer_"));

beforeEach(() => {
  role = "customer";
  cookieValue = undefined;
  events.length = 0;
  signupUrls.length = 0;
});

describe("customer sign-up from a tagged post", () => {
  it("records the new account with the post's tag", async () => {
    cookieValue = "facebook_group:c1";
    await signup(null, form({ fullName: "Cara Customer", email: "customer@example.invalid", password: "a-long-password", role: "customer", agreedToTerms: "on", next: "/dashboard" }));
    expect(customerEvents()).toEqual([["customer_account_created", { source: "facebook_group", campaign: "c1", detail: "email", userId: USER_ID }]]);
  });

  it("puts the tag in the confirmation link's return path", async () => {
    cookieValue = "facebook_group:c1";
    await signup(null, form({ fullName: "Cara Customer", email: "customer@example.invalid", password: "a-long-password", role: "customer", agreedToTerms: "on", next: "/dashboard" }));
    const redirectTo = new URL(signupUrls[0]).searchParams.get("redirect_to")!;
    expect(new URL(redirectTo).searchParams.get("next")).toBe("/dashboard?src=facebook_group&utm_content=c1");
  });

  it("still records untagged customer accounts (no source), and nothing extra for vendors", async () => {
    await signup(null, form({ fullName: "Cara Customer", email: "customer@example.invalid", password: "a-long-password", role: "customer", agreedToTerms: "on", next: "/dashboard" }));
    expect(customerEvents()).toEqual([["customer_account_created", { source: null, campaign: null, detail: "email", userId: USER_ID }]]);

    events.length = 0;
    role = "vendor";
    cookieValue = "facebook_group:c1";
    await signup(
      null,
      form({ fullName: "Vee Vendor", email: "v@example.invalid", password: "a-long-password", role: "vendor", agreedToTerms: "on", agreedToVendorAgreement: "on" })
    );
    expect(customerEvents()).toEqual([]);
  });
});

describe("customer email confirmation", () => {
  it("by code, in the same browser: tag from the cookie", async () => {
    cookieValue = "facebook_group:p1";
    await swallow(verifySignupCode(null, form({ email: "customer@example.invalid", code: "123456", next: "/dashboard" })));
    expect(customerEvents()).toEqual([["customer_email_confirmed", { source: "facebook_group", campaign: "p1", detail: "code", userId: USER_ID }]]);
  });

  it("by the email link in another browser (no cookie): tag from the return path", async () => {
    const f = form({ token_hash: "pkce_" + "a".repeat(24), type: "signup", next: "/dashboard?src=facebook_group&utm_content=c2" });
    await swallow(confirmEmailLink(f));
    expect(customerEvents()).toEqual([["customer_email_confirmed", { source: "facebook_group", campaign: "c2", detail: "link", userId: USER_ID }]]);
  });

  it("never for vendors", async () => {
    role = "vendor";
    cookieValue = "facebook_group:c1";
    await swallow(verifySignupCode(null, form({ email: "customer@example.invalid", code: "123456", next: "/vendor-signup" })));
    expect(customerEvents()).toEqual([]);
  });
});
