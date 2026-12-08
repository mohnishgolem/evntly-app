import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// /api/track: customer page views (home, explore, plan, vendor) record the
// post tag (source + campaign) from the page's own link, else the customer
// cookie. Share profile and quote links still win on vendor pages, and
// founding pages keep their own attribution.

const VENDOR = "d5984a9a-70dc-4e42-a1ce-dcdd2022d1d7";
const VISITOR = "visitor-1234-abcd";
const rows: Record<string, unknown>[] = [];
let insertError: { message: string } | null = null;
let cookieJar: Record<string, string> = {};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        rows.push(row);
        const error = insertError && "campaign" in row ? insertError : null;
        return { error };
      },
    }),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), clientIpFrom: () => "1.2.3.4" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (cookieJar[name] ? { name, value: cookieJar[name] } : undefined) }),
}));

const { POST } = await import("@/app/api/track/route");

const track = (body: Record<string, unknown>) =>
  POST(new NextRequest("https://evntlyapp.com/api/track", { method: "POST", body: JSON.stringify({ visitorId: VISITOR, ...body }) }));

beforeEach(() => {
  rows.length = 0;
  insertError = null;
  cookieJar = {};
});

describe("customer page views", () => {
  it("record the page's own post tag", async () => {
    await track({ kind: "plan", params: { src: "facebook_group", utm_content: "c1" } });
    expect(rows[0]).toMatchObject({ kind: "plan", source: "facebook_group", campaign: "c1" });
  });

  it("fall back to the first post that brought this browser", async () => {
    cookieJar.evntly_cust_src = "facebook_group:p1";
    for (const kind of ["home", "explore", "plan"]) await track({ kind });
    await track({ kind: "vendor", vendorId: VENDOR });
    expect(rows.map((r) => [r.kind, r.source, r.campaign])).toEqual([
      ["home", "facebook_group", "p1"],
      ["explore", "facebook_group", "p1"],
      ["plan", "facebook_group", "p1"],
      ["vendor", "facebook_group", "p1"],
    ]);
  });

  it("let a vendor's Share profile or quote link win on their page", async () => {
    cookieJar.evntly_cust_src = "facebook_group:p1";
    await track({ kind: "vendor", vendorId: VENDOR, params: { src: "share_qr" } });
    expect(rows[0]).toMatchObject({ kind: "vendor", source: "share_qr" });
    expect(rows[0]).not.toHaveProperty("campaign");
  });

  it("store nothing extra when untagged", async () => {
    await track({ kind: "home" });
    expect(rows[0]).not.toHaveProperty("source");
    expect(rows[0]).not.toHaveProperty("campaign");
  });

  it("never mix the customer cookie into founding pages", async () => {
    cookieJar.evntly_cust_src = "facebook_group:p1";
    await track({ kind: "founding" });
    expect(rows[0]).not.toHaveProperty("source");
    expect(rows[0]).not.toHaveProperty("campaign");
  });

  it("are still counted if the campaign column isn't there yet", async () => {
    insertError = { message: "Could not find the 'campaign' column of 'page_views' in the schema cache" };
    await track({ kind: "plan", params: { src: "facebook_group", utm_content: "c1" } });
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ kind: "plan", source: "facebook_group" });
    expect(rows[1]).not.toHaveProperty("campaign");
  });
});
