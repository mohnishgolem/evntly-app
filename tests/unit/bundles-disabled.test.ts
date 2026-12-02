import { afterEach, describe, expect, it, vi } from "vitest";

// Bundles are off unless BUNDLES_ENABLED=on: nothing reaches the database.
const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));

import { BUNDLES_DISABLED_ERROR, bundlesEnabled } from "@/lib/config";
import { bookBundle, createCombinedPackage, respondToPackageInvite } from "@/lib/actions/bundles";
import { NAV_SETS, drawerSections, MARKETPLACE_NAV } from "@/lib/nav";

afterEach(() => {
  delete process.env.BUNDLES_ENABLED;
  createClient.mockReset();
});

describe("combined bundles switched off", () => {
  it("is off by default and only 'on' turns it back on", () => {
    expect(bundlesEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(bundlesEnabled({ BUNDLES_ENABLED: "true" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(bundlesEnabled({ BUNDLES_ENABLED: "on" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });

  it("refuses to create, join or book a bundle without touching the database", async () => {
    expect(
      await createCombinedPackage({ name: "x", description: "", category: "dj", bundleDiscountAmount: 0, myComponentPrice: 1, participants: [] }),
    ).toEqual({ error: BUNDLES_DISABLED_ERROR });
    expect(await respondToPackageInvite("p1", "accept")).toEqual({ error: BUNDLES_DISABLED_ERROR });
    expect(await bookBundle("b1", { eventDate: "2027-03-01" } as Parameters<typeof bookBundle>[1])).toEqual({ error: BUNDLES_DISABLED_ERROR });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("no navigation surface links to bundles", () => {
    const all = [...Object.values(NAV_SETS).flat(), ...MARKETPLACE_NAV, ...(["guest", "customer", "vendor", "admin"] as const).flatMap((r) => drawerSections(r).flatMap((s) => s.items))];
    expect(all.map((i) => i.href).filter((h) => h.includes("bundles"))).toEqual([]);
  });
});
