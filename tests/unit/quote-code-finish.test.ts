import { beforeEach, describe, expect, it, vi } from "vitest";

// Signing in with the quote email's button skips the form's name and
// marketing fields, so the form sends what this browser saved with the draft
// (finishQuoteCodeDetails). It only fills in what's missing on the person's
// own freshly confirmed customer account.
let user: Record<string, unknown> | null;
let dbRole: string | null;
const updates: unknown[] = [];
const rpcs: unknown[][] = [];
const client = {
  auth: {
    getUser: async () => ({ data: { user } }),
    updateUser: vi.fn(async ({ data }: { data: unknown }) => (updates.push(data), { error: null })),
  },
  rpc: vi.fn(async (...a: unknown[]) => (rpcs.push(a), { error: null })),
  from: () => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: dbRole ? { role: dbRole } : null, error: null }) };
    return chain;
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => null }));

const { finishQuoteCodeDetails } = await import("@/lib/actions/guest-quote");
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeEach(() => {
  user = { id: "u1", email_confirmed_at: ago(60 * 1000), user_metadata: { full_name: null } };
  dbRole = "customer";
  updates.length = 0;
  rpcs.length = 0;
});

describe("finishQuoteCodeDetails", () => {
  it("names a freshly confirmed customer and records their marketing opt-in", async () => {
    await finishQuoteCodeDetails({ firstName: " Sam ", marketingOptIn: true });
    expect(updates).toEqual([{ full_name: "Sam" }]);
    expect(rpcs).toEqual([["set_marketing_consent", { p_granted: true, p_context: "settings" }]]);
  });

  it("keeps a name the account already has", async () => {
    user = { ...user, user_metadata: { full_name: "Samantha" } };
    await finishQuoteCodeDetails({ firstName: "Sam" });
    expect(updates).toEqual([]);
  });

  it("doesn't opt an older account in from a leftover draft", async () => {
    user = { ...user, email_confirmed_at: ago(2 * 60 * 60 * 1000) };
    await finishQuoteCodeDetails({ marketingOptIn: true });
    expect(rpcs).toEqual([]);
  });

  it("does nothing signed out or for a vendor", async () => {
    dbRole = "vendor";
    await finishQuoteCodeDetails({ firstName: "Sam", marketingOptIn: true });
    user = null;
    await finishQuoteCodeDetails({ firstName: "Sam", marketingOptIn: true });
    expect(updates).toEqual([]);
    expect(rpcs).toEqual([]);
  });
});
