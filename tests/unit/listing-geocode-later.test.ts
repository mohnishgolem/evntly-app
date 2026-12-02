import { beforeEach, describe, expect, it, vi } from "vitest";

// Saving a listing no longer waits for the suburb lookup (an external call):
// the row is inserted without coordinates, then filled in after the response
// (inline here: after() needs a request scope).
const calls: { op: string; table?: string; row?: Record<string, unknown>; filters?: string[] }[] = [];
let geocodeResult: { latitude: number; longitude: number } | null = { latitude: -33.83, longitude: 151.24 };
const order: string[] = [];

vi.mock("@/lib/geocode", () => ({
  geocodeSuburb: vi.fn(async () => {
    order.push("geocode");
    return geocodeResult;
  }),
  isInAustralia: (lat: number, lng: number) => lat < -9 && lat > -44 && lng > 112 && lng < 154,
}));

function stub() {
  const update = (row: Record<string, unknown>) => {
    const filters: string[] = [];
    const q = {
      eq: (k: string, v: string) => (filters.push(`${k}=${v}`), q),
      is: (k: string, v: null) => (filters.push(`${k} is ${v}`), q),
      then: (res: (v: { error: null }) => void) => {
        calls.push({ op: "update", row, filters });
        order.push("update");
        res({ error: null });
      },
    };
    return q;
  };
  return {
    rpc: (fn: string) => {
      const chain = {
        select: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: fn === "my_service_providers" && calls.some((c) => c.op === "insert") ? { id: "sp-1" } : fn === "record_legal_acceptance" ? null : null, error: null }),
      };
      if (fn === "record_legal_acceptance") return Promise.resolve({ error: null }) as unknown as typeof chain;
      return chain;
    },
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        calls.push({ op: "insert", table, row });
        order.push("insert");
        return { error: null };
      },
      update,
    }),
  };
}

const { createVendorListing } = await import("@/lib/vendor-listing-create");
const listing = {
  businessName: "Harbourlight",
  bio: "",
  serviceType: "photographer",
  city: "Mosman",
  locationsServiced: ["Mosman"],
  eventTypes: ["Wedding"],
  pricingModel: "from",
  basePrice: 900,
  hourlyRate: null,
  abn: "53004085616",
} as unknown as Parameters<typeof createVendorListing>[2];

beforeEach(() => {
  calls.length = 0;
  order.length = 0;
  geocodeResult = { latitude: -33.83, longitude: 151.24 };
});

describe("listing save: geocoding off the critical path", () => {
  it("inserts without coordinates first, then fills them for this listing only if still empty", async () => {
    const res = await createVendorListing(stub() as never, { id: "u1", email: "jo@x.example" }, listing, { acceptedVendorAgreement: true });
    expect(res).toEqual({ providerId: "sp-1" });
    expect(order.indexOf("insert")).toBeLessThan(order.indexOf("geocode"));
    const insert = calls.find((c) => c.op === "insert" && c.table === "service_providers")!;
    expect(insert.row).toMatchObject({ latitude: null, longitude: null, city: "Mosman" });
    const upd = calls.find((c) => c.op === "update" && "latitude" in (c.row ?? {}))!;
    expect(upd.row).toEqual({ latitude: -33.83, longitude: 151.24 });
    expect(upd.filters).toEqual(expect.arrayContaining(["owner_user_id=u1", "latitude is null", "id=sp-1"]));
  });

  it("a failed lookup leaves the listing exactly as before (no coordinates, no error)", async () => {
    geocodeResult = null;
    const res = await createVendorListing(stub() as never, { id: "u1", email: "jo@x.example" }, listing, { acceptedVendorAgreement: true });
    expect(res).toEqual({ providerId: "sp-1" });
    expect(calls.filter((c) => c.op === "update" && "latitude" in (c.row ?? {}))).toEqual([]);
  });

  it("uses the form's own coordinates and skips the lookup", async () => {
    await createVendorListing(stub() as never, { id: "u1", email: "jo@x.example" }, { ...listing, latitude: -33.9, longitude: 151.2 }, { acceptedVendorAgreement: true });
    expect(order).not.toContain("geocode");
    expect(calls.find((c) => c.op === "insert")!.row).toMatchObject({ latitude: -33.9, longitude: 151.2 });
  });
});
