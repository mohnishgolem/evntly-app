import { beforeEach, describe, expect, it, vi } from "vitest";

// Accounts made by the guest quote code (signInWithOtp creates them before
// the inbox is proved). Counted once, and only from facts the person can't
// edit: when the email was confirmed, when the account was made, and the
// role in public.users. user_metadata is only a hint.
const consents: unknown[][] = [];
const steps: { event: string; next: unknown; detail: string }[] = [];
const shareAccounts: unknown[][] = [];
let consentsOk = true;
vi.mock("@/lib/signup-consents", () => ({
  recordSignupConsents: vi.fn(async (...a: unknown[]) => {
    consents.push(a);
    return consentsOk;
  }),
}));
vi.mock("@/lib/customer-attribution", () => ({
  recordCustomerAccountStep: vi.fn(async (event: string, o: { next: unknown; detail: string }) => void steps.push({ event, next: o.next, detail: o.detail })),
}));
vi.mock("@/lib/share-funnel", () => ({ recordShareAccount: vi.fn(async (...a: unknown[]) => void shareAccounts.push(a)) }));
const passwordUpdates: { id: string; attrs: { password?: string } }[] = [];
let adminAvailable = true;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () =>
    adminAvailable
      ? { auth: { admin: { updateUserById: async (id: string, attrs: { password?: string }) => (passwordUpdates.push({ id, attrs }), { error: null }) } } }
      : null,
}));

const { recordQuoteCodeAccount, secureQuoteCodeConfirmation, confirmedJustNow } = await import("@/lib/quote-code-account");

let dbRole: string | null = "customer";
const updates: Record<string, unknown>[] = [];
const supabase = {
  auth: { updateUser: vi.fn(async ({ data }: { data: Record<string, unknown> }) => void updates.push(data)) },
  from: (table: string) => {
    expect(table).toBe("users");
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: dbRole ? { role: dbRole } : null, error: null }) };
    return chain;
  },
};
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60 * 1000;
const fresh = (meta: Record<string, unknown> = {}) => ({
  id: "u1",
  created_at: ago(5 * MIN),
  email_confirmed_at: ago(10 * 1000),
  user_metadata: { role: "customer", signup_via: "quote_code", ...meta },
});
const NEXT = "/vendor/0b5f8a2e-6c1d-4e7f-9a3b-2c4d6e8f0a1b?book=1&src=share_qr";
const run = (user: ReturnType<typeof fresh>, o: Partial<{ firstName: string; marketing: boolean; detail: string }> = {}) =>
  recordQuoteCodeAccount(supabase as never, user as never, { next: NEXT, marketing: o.marketing ?? false, firstName: o.firstName, detail: o.detail ?? "email_code" });

beforeEach(() => {
  consents.length = 0;
  steps.length = 0;
  shareAccounts.length = 0;
  updates.length = 0;
  consentsOk = true;
  dbRole = "customer";
});

describe("recordQuoteCodeAccount", () => {
  it("records a fresh quote-code account once: consents first, then the sign-up steps", async () => {
    expect(await run(fresh(), { firstName: "Sam", marketing: true })).toMatchObject({ isNew: true, recorded: true });
    expect(consents).toEqual([["u1", "customer", true]]);
    expect(updates).toEqual([{ full_name: "Sam", signup_recorded: true }]);
    expect(shareAccounts).toEqual([["u1", NEXT, "email"]]);
    expect(steps.map((s) => `${s.event}:${s.detail}`)).toEqual(["customer_account_created:email_code"]);
  });

  it("replaces a name someone set before the inbox was proved with the one typed in the form", async () => {
    await run(fresh({ full_name: "Squatter Name" }), { firstName: "Sam" });
    expect(updates[0]).toMatchObject({ full_name: "Sam" });
  });

  it("clears a squatted name when no name was typed (the email's link)", async () => {
    await run(fresh({ full_name: "Squatter Name" }), { detail: "link" });
    expect(updates[0]).toMatchObject({ full_name: null, signup_recorded: true });
    expect(consents).toEqual([["u1", "customer", false]]);
  });

  it("ignores metadata replayed onto an old account", async () => {
    // Anyone signed in can set signup_via / signup_recorded:false themselves.
    const replay = { ...fresh({ signup_recorded: false }), created_at: "2026-10-01T00:00:00Z", email_confirmed_at: "2026-10-01T00:05:00Z" };
    expect(await run(replay)).toMatchObject({ isNew: false });
    expect(consents).toHaveLength(0);
    expect(steps).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("counts an account that sat unconfirmed for a while (a guest back after their first code expired)", async () => {
    expect(await run({ ...fresh(), created_at: ago(3 * 24 * 60 * MIN) }, { firstName: "Sam" })).toMatchObject({ isNew: true, recorded: true });
    expect(consents).toHaveLength(1);
  });

  it("doesn't count an account twice, but still uses the name typed now", async () => {
    // signup_recorded is only a hint (someone could set it on an account
    // they started for this address), so the name is replaced regardless.
    expect(await run(fresh({ signup_recorded: true, full_name: "Squatter Name" }), { firstName: "Sam" })).toMatchObject({ isNew: false });
    expect(consents).toHaveLength(0);
    expect(updates).toEqual([{ full_name: "Sam" }]);
  });

  it("takes the role from public.users, not user_metadata", async () => {
    dbRole = "vendor";
    expect(await run(fresh({ role: "customer" }))).toMatchObject({ isNew: false });
    dbRole = null;
    expect(await run(fresh())).toMatchObject({ isNew: false });
    expect(consents).toHaveLength(0);
  });

  it("leaves accounts made another way (password sign-up) to their own bookkeeping", async () => {
    expect(await run(fresh({ signup_via: undefined }))).toMatchObject({ isNew: false });
    expect(consents).toHaveLength(0);
    expect(steps).toHaveLength(0);
  });

  it("if the consents don't save, the account isn't marked or counted, so the next sign-in tries again", async () => {
    consentsOk = false;
    expect(await run(fresh(), { firstName: "Sam" })).toMatchObject({ isNew: true, recorded: false });
    expect(updates).toEqual([{ full_name: "Sam" }]);
    expect(steps).toHaveLength(0);
    expect(shareAccounts).toHaveLength(0);
  });
});

describe("secureQuoteCodeConfirmation", () => {
  beforeEach(() => {
    passwordUpdates.length = 0;
    adminAvailable = true;
  });

  it("replaces the password with a long random one, different each time", async () => {
    expect(await secureQuoteCodeConfirmation("u1")).toBe(true);
    expect(await secureQuoteCodeConfirmation("u1")).toBe(true);
    expect(passwordUpdates.map((p) => p.id)).toEqual(["u1", "u1"]);
    const [a, b] = passwordUpdates.map((p) => p.attrs.password ?? "");
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a).not.toBe(b);
  });

  it("reports failure without throwing when the service role isn't set", async () => {
    adminAvailable = false;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await secureQuoteCodeConfirmation("u1")).toBe(false);
    err.mockRestore();
  });
});

describe("confirmedJustNow", () => {
  it("is true only for a confirmation in the last couple of minutes", () => {
    expect(confirmedJustNow({ email_confirmed_at: ago(30 * 1000) })).toBe(true);
    expect(confirmedJustNow({ email_confirmed_at: ago(5 * MIN) })).toBe(false);
    expect(confirmedJustNow({ email_confirmed_at: null })).toBe(false);
  });
});
