import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";

// A customer's quote request carries the post tag that first brought them to
// Evntly (evntly_cust_src), whichever way they sent it. A vendor's Share
// profile attribution (share_source) is unchanged and stored alongside.

let current: ReturnType<typeof fakeSupabase>;
const jar: Record<string, string | undefined> = {};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => current.client }));
vi.mock("@/lib/supabase/admin", () => ({ quoteParticipantEmail: vi.fn(async () => null) }));
vi.mock("@/lib/email", () => ({ notify: vi.fn(), formatEventDate: (d: string) => d, formatAmount: (n: number) => `$${n}` }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar[name] ? { name, value: jar[name] } : undefined) }),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), RATE_LIMIT_ERROR: "Too many attempts." }));

const { requestQuote } = await import("@/lib/actions/quotes");

const draft = { eventDate: "2099-03-14", eventType: "Birthday", location: "Parramatta", estimatedGuests: 60, budgetRange: "1000-2000" };
const setup = (...inserts: { data: unknown; error?: unknown }[]) => {
  let n = 0;
  current = fakeSupabase({ user: { id: "u1", email: "u1@example.invalid" }, results: { service_providers: { data: { is_demo: false } } } });
  // Each insert attempt gets the next answer (the last one repeats).
  const from = current.client.from;
  current.client.from = vi.fn((table: string) => {
    const b = from(table) as Record<string, unknown>;
    if (table !== "quote_requests") return b;
    const insert = b.insert as (p: unknown) => Record<string, unknown>;
    b.insert = vi.fn((p: unknown) => {
      const chain = insert(p);
      const answer = inserts[Math.min(n++, inserts.length - 1)] ?? { data: { id: "q1", service_type: "dj" } };
      chain.single = vi.fn(async () => answer);
      return chain;
    });
    return b;
  });
};
const inserts = () => current.writes.filter((w) => w.table === "quote_requests" && w.op === "insert").map((w) => w.payload as Record<string, unknown>);

beforeEach(() => {
  for (const k of Object.keys(jar)) delete jar[k];
});

describe("customer post attribution on quote requests", () => {
  it("stores the post tag from the customer cookie", async () => {
    jar.evntly_cust_src = "facebook_group:c1";
    setup({ data: { id: "q1", service_type: "dj" } });
    expect(await requestQuote("v1", draft)).toEqual({ success: true, quoteId: "q1" });
    expect(inserts()[0]).toMatchObject({ source: "facebook_group", campaign: "c1" });
  });

  it("works for planner and smart-match requests too", async () => {
    jar.evntly_cust_src = "facebook_group:p1";
    setup({ data: { id: "q1", service_type: "dj" } });
    await requestQuote("v1", draft, "e1", { origin: "smart_match" });
    expect(inserts()[0]).toMatchObject({ source: "facebook_group", campaign: "p1" });
  });

  it("keeps share attribution alongside", async () => {
    jar.evntly_cust_src = "facebook_group:c1";
    jar.evntly_share_src = "share_qr";
    setup({ data: { id: "q1", service_type: "dj" } });
    await requestQuote("v1", draft);
    expect(inserts()[0]).toMatchObject({ share_source: "share_qr", source: "facebook_group", campaign: "c1" });
  });

  it("stores nothing for a missing or tampered cookie", async () => {
    jar.evntly_cust_src = "evil:<x>";
    setup({ data: { id: "q1", service_type: "dj" } });
    await requestQuote("v1", draft);
    expect(inserts()[0]).not.toHaveProperty("source");
    expect(inserts()[0]).not.toHaveProperty("campaign");
  });

  it("never costs a quote request if the migration isn't applied yet", async () => {
    jar.evntly_cust_src = "facebook_group:c1";
    jar.evntly_share_src = "share_link";
    setup(
      { data: null, error: { code: "PGRST204", message: "Could not find the 'campaign' column of 'quote_requests' in the schema cache" } },
      { data: { id: "q1", service_type: "dj" } }
    );
    expect(await requestQuote("v1", draft)).toEqual({ success: true, quoteId: "q1" });
    expect(inserts()).toHaveLength(2);
    expect(inserts()[1]).not.toHaveProperty("source");
    expect(inserts()[1]).not.toHaveProperty("campaign");
    expect(inserts()[1]).toMatchObject({ share_source: "share_link" });
  });
});
