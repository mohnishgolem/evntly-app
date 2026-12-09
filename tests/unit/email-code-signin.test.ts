import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// Passwordless sign-in for the listing journey (workstream B, PR 2). The REAL
// Supabase client with only the network faked, so the tests see exactly what
// Supabase Auth receives.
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
  user: { id: "u1", aud: "authenticated", email: "jo@studio.example", user_metadata: { role: "vendor" }, app_metadata: { provider: "email" }, created_at: now(), email_confirmed_at: now(), ...user },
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
  if (url.includes("/auth/v1/user")) return json({ id: "u1" });
  if (url.includes("/auth/v1/factors")) return json([]);
  return json({});
});
const client = createClient("https://example.supabase.co", "anon-test-key", {
  auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  global: { fetch: fakeFetch as unknown as typeof fetch },
});

const redirect = vi.fn((path: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { path });
});
let rateLimitOk = true;
let draftCookie: string | undefined;
const funnel: { event: string; detail?: string | null }[] = [];
const consents: unknown[] = [];
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("next/navigation", () => ({ redirect: (p: string) => redirect(p) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "https://evntlyapp.com" }),
  cookies: async () => ({ get: (n: string) => (n === "evntly_vdraft" && draftCookie ? { value: draftCookie } : undefined), set: vi.fn() }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => null }));
vi.mock("@/lib/signup-consents", () => ({ recordSignupConsents: vi.fn(async (...a: unknown[]) => void consents.push(a)) }));
vi.mock("@/lib/funnel-events", () => ({
  recordFunnelEvent: vi.fn(async (event: string, opts: { detail?: string | null } = {}) => void funnel.push({ event, detail: opts.detail })),
}));
vi.mock("@/lib/meta-capi", () => ({ recordVendorRegistration: vi.fn(async () => ({ sent: true })) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => rateLimitOk), clientIp: vi.fn(async () => "1.2.3.4"), RATE_LIMIT_ERROR: "Too many attempts." }));

process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-0123456789";
const { requestEmailCode, verifyEmailCode } = await import("@/lib/actions/auth");
const { openHandoff } = await import("@/lib/vendor-journey/handoff");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
async function redirectedTo(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { path?: string }).path ?? null;
  }
}

beforeEach(() => {
  calls.length = 0;
  funnel.length = 0;
  consents.length = 0;
  redirect.mockClear();
  rateLimitOk = true;
  draftCookie = undefined;
  otpReply = { status: 200, body: {} };
  verifyReply = { status: 200, body: session({}) };
});

describe("requestEmailCode", () => {
  it("needs a valid email and the Terms, before asking Supabase", async () => {
    const res = await requestEmailCode(null, form({ email: "not-an-email" }));
    expect(res?.fieldErrors?.email).toBeTruthy();
    expect(res?.fieldErrors?.agreedToTerms).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("sends a code that creates the account if needed (one account per email)", async () => {
    const res = await requestEmailCode(null, form({ email: " Jo@Studio.example ", agreedToTerms: "on" }));
    expect(res).toMatchObject({ codeSent: true, email: "Jo@Studio.example", next: "/become-a-vendor/continue" });
    const otp = calls.find((c) => c.url.includes("/auth/v1/otp"));
    expect(otp?.body).toMatchObject({ email: "Jo@Studio.example", create_user: true, data: { role: "vendor" } });
    // The email's link comes back through our callback, then the journey.
    const redirectTo = new URL(String(otp?.url)).searchParams.get("redirect_to")!;
    expect(new URL(redirectTo).searchParams.get("next")).toBe("/become-a-vendor/continue");
    expect(funnel).toEqual([{ event: "signup_attempt", detail: "email_code" }]);
  });

  it("seals this browser's draft into the link, for that email only", async () => {
    draftCookie = "draft-token-abc";
    const res = await requestEmailCode(null, form({ email: "jo@studio.example", agreedToTerms: "on" }));
    const h = new URL(res!.next!, "https://x.invalid").searchParams.get("h");
    expect(h).toBeTruthy();
    expect(res!.next).not.toContain("draft-token-abc");
    expect(res!.next).not.toContain("studio");
    expect(openHandoff(h, "JO@studio.example")).toBe("draft-token-abc");
    expect(openHandoff(h, "someone@else.example")).toBeNull();
  });

  it("never sends people off the journey, even with a crafted next", async () => {
    for (const next of ["https://evil.example", "/admin", "//evil.example", "/become-a-vendor/claim/xyz"]) {
      const res = await requestEmailCode(null, form({ email: "jo@studio.example", agreedToTerms: "on", next }));
      expect(res?.next).toBe("/become-a-vendor/continue");
    }
  });

  it("answers the same whether or not the address exists, and reports only outages", async () => {
    otpReply = { status: 422, body: { error_code: "otp_disabled", msg: "Signups not allowed" } };
    expect(await requestEmailCode(null, form({ email: "jo@studio.example", agreedToTerms: "on" }))).toMatchObject({ codeSent: true });
    otpReply = { status: 429, body: { error_code: "over_email_send_rate_limit", msg: "slow down" } };
    expect((await requestEmailCode(null, form({ email: "jo@studio.example", agreedToTerms: "on" })))?.error).toMatch(/couldn't send/);
  });

  it("is rate limited per visitor and per address", async () => {
    rateLimitOk = false;
    expect((await requestEmailCode(null, form({ email: "jo@studio.example", agreedToTerms: "on" })))?.error).toMatch(/Too many/);
    expect(calls).toHaveLength(0);
  });

  it("a resend from the code screen keeps the code screen", async () => {
    const res = await requestEmailCode(null, form({ email: "jo@studio.example", resend: "1" }));
    expect(res).toMatchObject({ codeSent: true, resent: true });
  });
});

describe("verifyEmailCode", () => {
  it("checks the code for that email and lands in the journey", async () => {
    draftCookie = "draft-token-abc";
    const to = await redirectedTo(verifyEmailCode(null, form({ email: "jo@studio.example", code: "123 456", next: "/become-a-vendor/continue?h=abc" })));
    expect(calls.find((c) => c.url.includes("/auth/v1/verify"))?.body).toMatchObject({ email: "jo@studio.example", token: "123456", type: "email" });
    expect(to).toBe("/become-a-vendor/save");
    // New account: consents, sign-up steps and the claim-funnel auth step.
    expect(consents).toHaveLength(1);
    expect(funnel.map((f) => `${f.event}:${f.detail}`)).toEqual(["account_created:email_code", "email_confirmed:email_code", "auth_completed:email_code"]);
  });

  it("a returning account (password or Google) signs in without new sign-up steps", async () => {
    verifyReply = { status: 200, body: session({ created_at: "2026-10-01T00:00:00Z", email_confirmed_at: "2026-10-01T00:05:00Z", user_metadata: { full_name: "Jo", role: "vendor" } }) };
    const to = await redirectedTo(verifyEmailCode(null, form({ email: "jo@studio.example", code: "123456" })));
    expect(to).toBe("/become-a-vendor/save");
    expect(consents).toHaveLength(0);
    expect(funnel.map((f) => f.event)).not.toContain("account_created");
  });

  it("keeps the code form on a wrong or expired code", async () => {
    verifyReply = { status: 403, body: { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" } };
    const res = await verifyEmailCode(null, form({ email: "jo@studio.example", code: "123456", next: "/become-a-vendor/continue" }));
    expect(res).toMatchObject({ codeSent: true, email: "jo@studio.example" });
    expect(res?.fieldErrors?.code?.[0]).toMatch(/expired/);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("refuses off-journey destinations after sign-in", async () => {
    expect(await redirectedTo(verifyEmailCode(null, form({ email: "jo@studio.example", code: "123456", next: "/admin" })))).toBe("/become-a-vendor/save");
    // Another journey page is honoured as is.
    expect(await redirectedTo(verifyEmailCode(null, form({ email: "jo@studio.example", code: "123456", next: "/become-a-vendor/start?review=1" })))).toBe(
      "/become-a-vendor/start?review=1"
    );
  });
});
