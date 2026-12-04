import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";
import { earliestEventDate } from "@/lib/event-dates";

// Quote link actions (lib/actions/quote-links.ts) with fake Supabase clients:
// `session` is the signed-in user's client, `admin` the service role.

let session: ReturnType<typeof fakeSupabase>;
let admin: ReturnType<typeof fakeSupabase>;
let userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const notify = vi.fn();
const acceptQuote = vi.fn<(id: string) => Promise<{ success?: boolean; error?: string }>>(async () => ({ success: true }));
const rateLimit = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true);

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client, quoteParticipantEmail: vi.fn(async () => "vendor@example.test") }));
vi.mock("@/lib/email", () => ({ notify: (n: unknown) => notify(n), formatEventDate: (d: string) => d, formatAmount: (n: number) => `$${n}` }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": userAgent, "x-forwarded-for": "203.0.113.9" }) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...args: unknown[]) => rateLimit(...args), clientIpFrom: () => "203.0.113.9", RATE_LIMIT_ERROR: "Too many attempts." }));
vi.mock("@/lib/actions/quotes", () => ({ acceptQuote: (id: string) => acceptQuote(id) }));

const { createQuoteLink, withdrawQuoteLink, claimQuoteLink, recordQuoteLinkView } = await import("@/lib/actions/quote-links");

const VENDOR = { id: "00000000-0000-4000-8000-0000000000a1", email: "vendor@example.test" };
const CUSTOMER = { id: "00000000-0000-4000-8000-0000000000c1", email: "jess@example.test", user_metadata: { full_name: "Jess Customer" } };
const LISTING = "00000000-0000-4000-8000-0000000000b1";
const TOKEN = "A".repeat(43);
const input = {
  event: { eventDate: earliestEventDate(), eventType: "Wedding", location: "Mosman", estimatedGuests: 120, estimatedHours: 5 },
  reply: { amount: 1800, coverageHours: 5, travelFee: 100, inclusions: ["Lighting"], deliveryDays: null, deposit: 500, cancellationTerms: "", description: "" },
  note: "Thanks for asking",
  customerFirstName: "Jess",
};

const linkInserts = () => admin.writes.filter((w) => w.table === "vendor_quote_links" && w.op === "insert").map((w) => w.payload as Record<string, unknown>);

beforeEach(() => {
  vi.stubEnv("QUOTE_LINKS", "pilot");
  notify.mockClear();
  acceptQuote.mockClear();
  rateLimit.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("createQuoteLink", () => {
  const vendorSession = (listing: unknown = { id: LISTING, status: "approved", is_demo: false }) =>
    fakeSupabase({ user: VENDOR, results: { "rpc:my_service_providers": { data: listing } } });

  it("is hidden while QUOTE_LINKS is off", async () => {
    vi.stubEnv("QUOTE_LINKS", "off");
    session = vendorSession();
    admin = fakeSupabase({});
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/aren't available/);
    expect(linkInserts()).toHaveLength(0);
  });

  it("pilot: only listings an admin ticked", async () => {
    session = vendorSession();
    admin = fakeSupabase({ results: { vendor_quote_link_pilot: { data: null } } });
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/a few vendors first/);
    expect(linkInserts()).toHaveLength(0);
  });

  it("stores only the token's hash and returns the link once, with a suggested message", async () => {
    session = vendorSession();
    admin = fakeSupabase({
      results: {
        vendor_quote_link_pilot: { data: { vendor_id: LISTING } },
        vendor_quote_links: { data: null, count: 3 } as never,
        "vendor_quote_links:insert": { data: { id: "link-1" } },
      },
    });
    const res = await createQuoteLink(LISTING, input);
    expect(res?.error).toBeUndefined();
    const token = res!.url!.match(/\/q\/([A-Za-z0-9_-]{43})$/)?.[1];
    expect(token).toBeTruthy();
    expect(res!.message).toBe(`Hi Jess, here's your quote. You can see everything included and accept it here: ${res!.url}`);
    const row = linkInserts()[0];
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(token!);
    expect(row).toMatchObject({
      vendor_id: LISTING, vendor_user_id: VENDOR.id, customer_first_name: "Jess", suburb: "Mosman",
      quoted_amount: 1800, travel_fee_cents: 10000, deposit_cents: 50000, inclusions: ["Lighting"], vendor_note: "Thanks for asking",
    });
    // No customer contact details are ever stored.
    expect(Object.keys(row).some((k) => /email|phone/.test(k))).toBe(false);
  });

  it("refuses other people's, unapproved and sample listings", async () => {
    vi.stubEnv("QUOTE_LINKS", "on");
    admin = fakeSupabase({});
    session = vendorSession(null);
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/isn't your listing/);
    session = vendorSession({ id: LISTING, status: "pending_review", is_demo: false });
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/once your listing is live/);
    session = vendorSession({ id: LISTING, status: "approved", is_demo: true });
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/Sample listings/);
    expect(linkInserts()).toHaveLength(0);
  });

  it("validates like a quote reply, and allows 20 links a day", async () => {
    vi.stubEnv("QUOTE_LINKS", "on");
    session = vendorSession();
    admin = fakeSupabase({ results: { vendor_quote_links: { data: null, count: 20 } as never } });
    expect((await createQuoteLink(LISTING, { ...input, reply: { ...input.reply, deposit: 5000 } }))?.error).toBe("The deposit can't be more than the total.");
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/up to 20 quote links a day/);
    rateLimit.mockResolvedValueOnce(false);
    expect((await createQuoteLink(LISTING, input))?.error).toBe("Too many attempts.");
    expect(linkInserts()).toHaveLength(0);
  });

  it("caps links per vendor account (not per listing), and fails closed if the count fails", async () => {
    vi.stubEnv("QUOTE_LINKS", "on");
    session = vendorSession();
    // 20 already sent by this account (across listings): the count filters on vendor_user_id.
    admin = fakeSupabase({ results: { vendor_quote_links: { data: null, count: 0 } as never, "vendor_quote_links?vendor_user_id": { data: null, count: 20 } as never } });
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/up to 20 quote links a day/);
    expect(rateLimit).toHaveBeenCalledWith("quoteLinkVendor", VENDOR.id);

    admin = fakeSupabase({ results: { vendor_quote_links: { data: null, count: null, error: { message: "timeout" } } as never } });
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/try again/);
    admin = fakeSupabase({ results: { vendor_quote_links: { data: null, count: null } as never } });
    expect((await createQuoteLink(LISTING, input))?.error).toMatch(/try again/);
    expect(linkInserts()).toHaveLength(0);
  });

  it("refuses phone numbers, emails, @handles and links in the name, event type and suburb", async () => {
    vi.stubEnv("QUOTE_LINKS", "on");
    session = vendorSession();
    admin = fakeSupabase({ results: { vendor_quote_links: { data: null, count: 0 } as never } });
    const bad = [
      { ...input, customerFirstName: "Jess 0412 345 678" },
      { ...input, customerFirstName: "@jess.parties" },
      { ...input, event: { ...input.event, eventType: "Wedding, email me at jess@example.test" } },
      { ...input, event: { ...input.event, eventType: "Party see www.example.test" } },
      { ...input, event: { ...input.event, location: "Mosman https://example.test/me" } },
      { ...input, event: { ...input.event, location: "Mosman call 0298765432" } },
    ];
    for (const b of bad) expect((await createQuoteLink(LISTING, b))?.error).toMatch(/Leave out phone numbers, emails, @handles and links/);
    expect(linkInserts()).toHaveLength(0);
  });
});

describe("withdrawQuoteLink", () => {
  const LINK = "11111111-1111-4111-8111-111111111111";
  it("only the owner can withdraw, and only an active link", async () => {
    admin = fakeSupabase({ results: { vendor_quote_links: { data: { id: LINK, vendor_id: LISTING, status: "active" } }, "vendor_quote_links:update": { data: [{ id: LINK }] } } });
    session = fakeSupabase({ user: CUSTOMER, results: { "rpc:my_service_providers": { data: null } } });
    expect((await withdrawQuoteLink(LINK)).error).toBe("Link not found.");
    session = fakeSupabase({ user: VENDOR, results: { "rpc:my_service_providers": { data: { id: LISTING } } } });
    expect(await withdrawQuoteLink(LINK)).toEqual({ success: true });
    expect(admin.writes.find((w) => w.op === "update")?.payload).toEqual({ status: "withdrawn" });

    admin = fakeSupabase({ results: { vendor_quote_links: { data: { id: LINK, vendor_id: LISTING, status: "claimed" } } } });
    expect((await withdrawQuoteLink(LINK)).error).toMatch(/Only an active link/);
  });

  it("is refused while QUOTE_LINKS is off", async () => {
    vi.stubEnv("QUOTE_LINKS", "off");
    admin = fakeSupabase({ results: { vendor_quote_links: { data: { id: LINK, vendor_id: LISTING, status: "active" } }, "vendor_quote_links:update": { data: [{ id: LINK }] } } });
    session = fakeSupabase({ user: VENDOR, results: { "rpc:my_service_providers": { data: { id: LISTING } } } });
    expect((await withdrawQuoteLink(LINK)).error).toMatch(/aren't available/);
    expect(admin.writes).toHaveLength(0);
  });
});

describe("claimQuoteLink", () => {
  const claimAs = (result: string, quoteId: string | null = "q-1") => {
    admin = fakeSupabase({
      results: {
        "rpc:claim_vendor_quote_link": { data: [{ result, quote_request_id: quoteId }] },
        quote_requests: { data: { event_type: "Wedding", event_date: "2027-02-01", quoted_amount: 1800 } },
      },
    });
  };

  it("asks a signed-out visitor to sign in, and never claims", async () => {
    session = fakeSupabase({ user: null });
    claimAs("claimed");
    expect(await claimQuoteLink(TOKEN, { accept: true })).toEqual({ signIn: true });
    expect(admin.client.rpc).not.toHaveBeenCalled();
  });

  it("saves the quote and tells the vendor, without accepting", async () => {
    session = fakeSupabase({ user: CUSTOMER });
    claimAs("claimed");
    expect(await claimQuoteLink(TOKEN, { accept: false })).toEqual({ done: "saved" });
    expect(admin.client.rpc).toHaveBeenCalledWith("claim_vendor_quote_link", { p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/), p_customer: CUSTOMER.id });
    expect(acceptQuote).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ subject: "Jess saved your quote", to: "vendor@example.test" }));
  });

  it("accepts through the existing acceptQuote (accept_quote + the usual email)", async () => {
    session = fakeSupabase({ user: CUSTOMER });
    claimAs("claimed");
    expect(await claimQuoteLink(TOKEN, { accept: true })).toEqual({ done: "accepted" });
    expect(acceptQuote).toHaveBeenCalledWith("q-1");
    // Saving then accepting the same link later works too.
    claimAs("already_yours");
    expect(await claimQuoteLink(TOKEN, { accept: true })).toEqual({ done: "accepted" });
  });

  it("explains every refusal; a second claim fails cleanly", async () => {
    session = fakeSupabase({ user: CUSTOMER });
    for (const [result, text] of [
      ["taken", /already been saved to another account/],
      ["withdrawn", /withdrawn/],
      ["expired", /expired/],
      ["own_listing", /your own quote/],
      ["event_passed", /has passed/],
      ["unavailable", /isn't taking bookings/],
    ] as const) {
      claimAs(result, null);
      expect((await claimQuoteLink(TOKEN, { accept: true }))?.error).toMatch(text);
    }
    expect(acceptQuote).not.toHaveBeenCalled();
    expect((await claimQuoteLink("not-a-token", { accept: true }))?.error).toMatch(/doesn't work/);
  });

  it("one open request per vendor and date: points the customer to Quotes", async () => {
    session = fakeSupabase({ user: CUSTOMER });
    claimAs("open_request", null);
    const res = await claimQuoteLink(TOKEN, { accept: false });
    expect(res?.error).toMatch(/already have an open request with this vendor for that date.*Quotes/);
    expect(res?.openRequest).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it("the vendor's email uses only a clean first name, at most 40 characters", async () => {
    claimAs("claimed");
    session = fakeSupabase({ user: { ...CUSTOMER, user_metadata: { full_name: `  Je${String.fromCharCode(0)}ss${String.fromCharCode(0x202e)}\r\nBcc: x Customer` } } });
    await claimQuoteLink(TOKEN, { accept: false });
    expect(notify.mock.calls[0][0]).toMatchObject({ subject: "Je saved your quote", heading: "Je saved your quote" });
    notify.mockClear();
    claimAs("claimed");
    session = fakeSupabase({ user: { ...CUSTOMER, user_metadata: { full_name: "J".repeat(80) + " Customer" } } });
    await claimQuoteLink(TOKEN, { accept: false });
    expect(notify.mock.calls[0][0]).toMatchObject({ subject: `${"J".repeat(40)} saved your quote` });
    notify.mockClear();
    claimAs("claimed");
    session = fakeSupabase({ user: { ...CUSTOMER, user_metadata: { full_name: String.fromCharCode(7, 0x200b) } } });
    await claimQuoteLink(TOKEN, { accept: false });
    expect(notify.mock.calls[0][0]).toMatchObject({ subject: "Your customer saved your quote" });
  });

  it("the vendor's email states the real accept-by date", async () => {
    session = fakeSupabase({ user: CUSTOMER });
    admin = fakeSupabase({
      results: {
        "rpc:claim_vendor_quote_link": { data: [{ result: "claimed", quote_request_id: "q-1" }] },
        quote_requests: { data: { event_type: "Wedding", event_date: "2027-02-01", quoted_amount: 1800, expires_at: "2027-01-03T13:00:00Z" } },
      },
    });
    await claimQuoteLink(TOKEN, { accept: false });
    // 2027-01-03T13:00Z is 4 January in Sydney (ICU builds differ on the comma).
    expect(JSON.stringify(notify.mock.calls[0][0])).toMatch(/accept it until Mon,? 4 January 2027\./);
  });
});

describe("recordQuoteLinkView", () => {
  it("counts a person's browser once per beacon, never preview bots or the vendor", async () => {
    session = fakeSupabase({ user: null });
    admin = fakeSupabase({});
    await recordQuoteLinkView(TOKEN);
    expect(admin.client.rpc).toHaveBeenCalledWith("record_vendor_quote_link_view", { p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });

    admin = fakeSupabase({});
    userAgent = "WhatsApp/2.24.1.78 i";
    await recordQuoteLinkView(TOKEN);
    userAgent = "facebookexternalhit/1.1 Facebot Twitterbot/1.0";
    await recordQuoteLinkView(TOKEN);
    expect(admin.client.rpc).not.toHaveBeenCalled();

    userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
    session = fakeSupabase({ user: VENDOR });
    admin = fakeSupabase({ results: { vendor_quote_links: { data: { vendor_user_id: VENDOR.id } } } });
    await recordQuoteLinkView(TOKEN);
    expect(admin.client.rpc).not.toHaveBeenCalled();
  });
});
