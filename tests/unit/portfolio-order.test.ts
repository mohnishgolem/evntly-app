import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { isSameItemSet, makePortfolioCover, movePortfolioItem } from "@/lib/portfolio-order";

// 8 Dec 2026: vendors asked to choose their cover and photo order (the
// cover was whichever photo the database returned first).

describe("photo order helpers", () => {
  const ids = ["a", "b", "c", "d"];

  it("moves a photo one place earlier or later, and not past the ends", () => {
    expect(movePortfolioItem(ids, "c", -1)).toEqual(["a", "c", "b", "d"]);
    expect(movePortfolioItem(ids, "b", 1)).toEqual(["a", "c", "b", "d"]);
    expect(movePortfolioItem(ids, "a", -1)).toEqual(ids);
    expect(movePortfolioItem(ids, "d", 1)).toEqual(ids);
    expect(movePortfolioItem(ids, "zz", 1)).toEqual(ids);
  });

  it("makes a photo the cover by putting it first, keeping the rest in order", () => {
    expect(makePortfolioCover(ids, "c")).toEqual(["c", "a", "b", "d"]);
    expect(makePortfolioCover(ids, "a")).toEqual(ids);
    expect(makePortfolioCover(ids, "zz")).toEqual(ids);
  });

  it("only accepts an order that is exactly the listing's photos", () => {
    expect(isSameItemSet(["b", "a"], ["a", "b"])).toBe(true);
    expect(isSameItemSet(["a"], ["a", "b"])).toBe(false);
    expect(isSameItemSet(["a", "a"], ["a", "b"])).toBe(false);
    expect(isSameItemSet(["a", "x"], ["a", "b"])).toBe(false);
  });
});

// reorderPortfolio through the REAL Supabase client; only the network is faked.
type Call = { method: string; url: string; body: unknown };
const calls: Call[] = [];
let ownsListing = true;
let existing = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];

const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  if (url.includes("rpc/my_service_providers")) return json(ownsListing ? { id: "listing-1" } : null);
  if (method === "GET" && url.includes("/rest/v1/portfolio_items")) return json(existing);
  if (method === "PATCH") return new Response(null, { status: 204 });
  return json([]);
});

const client = createClient("https://example.supabase.co", "anon-test-key", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: fakeFetch as unknown as typeof fetch },
});
const getUser = vi.spyOn(client.auth, "getUser");

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/funnel-events", () => ({ recordFunnelEvent: vi.fn() }));
vi.mock("@/lib/vendor-journey/claim-funnel", () => ({ recordProfileEnhanced: vi.fn() }));

const { reorderPortfolio } = await import("@/lib/actions/portfolio");
const patches = () => calls.filter((c) => c.method === "PATCH" && c.url.includes("/rest/v1/portfolio_items"));

describe("reorderPortfolio", () => {
  beforeEach(() => {
    calls.length = 0;
    ownsListing = true;
    existing = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
    getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "v@example.com" } }, error: null } as never);
  });

  it("saves each photo's position, first = cover, only on the vendor's own rows", async () => {
    expect(await reorderPortfolio("listing-1", ["p3", "p1", "p2"])).toEqual({ success: true });
    const saved = patches().map((c) => ({ body: c.body, url: decodeURIComponent(c.url) }));
    expect(saved.map((s) => s.body)).toEqual([{ sort_order: 0 }, { sort_order: 1 }, { sort_order: 2 }]);
    expect(saved[0].url).toContain("id=eq.p3");
    for (const s of saved) {
      expect(s.url).toContain("provider_id=eq.listing-1");
      expect(s.url).toContain("owner_user_id=eq.user-1");
    }
  });

  it("refuses someone else's listing", async () => {
    ownsListing = false;
    expect(await reorderPortfolio("listing-1", ["p1", "p2", "p3"])).toHaveProperty("error");
    expect(patches()).toHaveLength(0);
  });

  it("refuses a stale list (a photo missing, added or repeated)", async () => {
    for (const order of [["p1", "p2"], ["p1", "p2", "p3", "p4"], ["p1", "p1", "p2"]]) {
      const res = await reorderPortfolio("listing-1", order);
      expect(res?.error).toMatch(/Refresh/);
    }
    expect(patches()).toHaveLength(0);
  });

  it("needs a signed-in vendor", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null } as never);
    expect(await reorderPortfolio("listing-1", ["p1", "p2", "p3"])).toEqual({ error: "Not logged in." });
  });
});
