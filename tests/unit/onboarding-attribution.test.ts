import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { newInviteToken } from "@/lib/founding/tokens";

// Two onboarding gaps found on 27 Nov 2026:
//  1. A draft built before sign-up was lost when the confirmation link opened
//     in another browser (no draft cookie there, no email on the draft).
//  2. ?utm_content= was dropped when ?src= wasn't a known source.

// ---- fakes -----------------------------------------------------------------
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined), set: vi.fn() }),
  headers: async () => new Headers(),
}));

type Row = { id: string; origin: "self" | "assisted"; email: string | null; claimed_at: string | null; revoked_at: string | null; expires_at: string; data: unknown };
let draftRow: Row | null = null;
const updates: { values: Record<string, unknown>; filters: [string, string, unknown][] }[] = [];

function fakeDb() {
  return {
    from: () => ({
      select: () => {
        const q = { eq: () => q, maybeSingle: async () => ({ data: draftRow, error: null }) };
        return q;
      },
      update: (values: Record<string, unknown>) => {
        const entry = { values, filters: [] as [string, string, unknown][] };
        updates.push(entry);
        const q = {
          eq: (c: string, v: unknown) => (entry.filters.push(["eq", c, v]), q),
          is: (c: string, v: unknown) => (entry.filters.push(["is", c, v]), q),
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        };
        return q;
      },
    }),
  };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), clientIpFrom: () => "1.2.3.4" }));

const funnel: Record<string, unknown>[] = [];
vi.mock("@/lib/funnel-events", async (orig) => {
  const real = await orig<typeof import("@/lib/funnel-events")>();
  return {
    ...real,
    recordFunnelEvent: vi.fn(async (event: string, opts: Record<string, unknown> = {}) => {
      funnel.push({ event, ...opts });
    }),
  };
});

const { linkDraftToSignupEmail, DRAFT_COOKIE } = await import("@/lib/vendor-journey/server");
const { POST } = await import("@/app/api/track/route");
const { CAMPAIGN_COOKIE, SOURCE_COOKIE } = await import("@/lib/founding/sources");

const future = new Date(Date.now() + 86_400_000).toISOString();
beforeEach(() => {
  jar.clear();
  updates.length = 0;
  funnel.length = 0;
  draftRow = { id: "d1", origin: "self", email: null, claimed_at: null, revoked_at: null, expires_at: future, data: {} };
});

// ---- 1. draft survives confirming email in another browser ----------------
describe("linking a draft to the sign-up email", () => {
  it("stores the new account's email on this browser's open self draft", async () => {
    jar.set(DRAFT_COOKIE, newInviteToken().token);
    expect(await linkDraftToSignupEmail("  Owner@Example.invalid ")).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0].values).toEqual({ email: "owner@example.invalid" });
    // Never overwrites an email or touches a claimed draft, even in a race.
    expect(updates[0].filters).toEqual(
      expect.arrayContaining([
        ["eq", "id", "d1"],
        ["is", "claimed_at", null],
        ["is", "email", null],
      ])
    );
  });

  it("does nothing without a draft cookie, for assisted drafts, or when an email is already set", async () => {
    expect(await linkDraftToSignupEmail("owner@example.invalid")).toBe(false);
    jar.set(DRAFT_COOKIE, newInviteToken().token);
    draftRow = { ...draftRow!, origin: "assisted" };
    expect(await linkDraftToSignupEmail("owner@example.invalid")).toBe(false);
    draftRow = { ...draftRow!, origin: "self", email: "first@example.invalid" };
    expect(await linkDraftToSignupEmail("owner@example.invalid")).toBe(false);
    draftRow = { ...draftRow!, email: null, claimed_at: future };
    expect(await linkDraftToSignupEmail("owner@example.invalid")).toBe(false);
    expect(updates).toHaveLength(0);
  });
});

// ---- 2. campaign tag kept with an unknown ?src= ---------------------------
function track(body: unknown) {
  return POST(
    new NextRequest("https://evntlyapp.com/api/track", {
      method: "POST",
      headers: { origin: "https://evntlyapp.com", "user-agent": "Mozilla/5.0 (iPhone) FBAN/FBIOS" },
      body: JSON.stringify(body),
    })
  );
}

describe("funnel step from a link with an unknown src", () => {
  const visitorId = "fd126872-a02c-4c0b-b603-46174cdfb8a0";

  it("keeps utm_content and saves it for the later server-side steps", async () => {
    const res = await track({ event: "vendor_cta", visitorId, detail: "sticky", params: { src: "facebook_group", utm_content: "grp1126_lucy" } });
    expect(funnel).toEqual([{ event: "vendor_cta", visitorId, detail: "sticky", campaign: "grp1126_lucy" }]);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith(`${CAMPAIGN_COOKIE}=grp1126_lucy;`))).toBe(true);
    // No made-up source: the column only takes known sources.
    expect(cookies.some((c) => c.startsWith(`${SOURCE_COOKIE}=`))).toBe(false);
  });

  it("doesn't replace a campaign this browser already has", async () => {
    jar.set(CAMPAIGN_COOKIE, "earlier_post");
    const res = await track({ event: "vendor_cta", visitorId, params: { src: "facebook_group", utm_content: "grp1126_lucy" } });
    expect(funnel[0]).toMatchObject({ campaign: "grp1126_lucy" });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("still records known sources with their campaign, as before", async () => {
    const res = await track({ event: "vendor_cta", visitorId, params: { src: "instagram_dm", utm_content: "exp25_p35" } });
    expect(funnel).toEqual([{ event: "vendor_cta", visitorId, detail: null, source: "instagram_dm", campaign: "exp25_p35" }]);
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${SOURCE_COOKIE}=instagram_dm;`))).toBe(true);
  });

  it("records untagged steps with the cookie's attribution", async () => {
    await track({ event: "builder_started", visitorId });
    expect(funnel).toEqual([{ event: "builder_started", visitorId, detail: null }]);
  });
});
