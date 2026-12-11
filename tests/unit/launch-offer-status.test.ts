import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Reply = { data: unknown; error: unknown };
const replies: { setting: Reply; taken: Reply } = {
  setting: { data: null, error: null },
  taken: { data: 0, error: null },
};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => replies.setting }) }) }),
    rpc: async () => replies.taken,
  }),
}));

async function teaser() {
  vi.resetModules();
  const { getLaunchOfferTeaser } = await import("@/lib/payments/launch-offer-status");
  return getLaunchOfferTeaser();
}

describe("launch offer teaser for customers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
    replies.setting = { data: { value: "true" }, error: null };
    replies.taken = { data: 2, error: null };
  });

  it("shows places left while the offer is open", async () => {
    expect(await teaser()).toBe("$50 off your first booking of $300 or more through Evntly · 3 of 5 left");
  });

  it("hides when switched off, full, or past 1 Feb 2027", async () => {
    replies.setting = { data: { value: "false" }, error: null };
    expect(await teaser()).toBeNull();
    replies.setting = { data: { value: "true" }, error: null };
    replies.taken = { data: 5, error: null };
    expect(await teaser()).toBeNull();
    replies.taken = { data: 0, error: null };
    vi.setSystemTime(new Date("2027-01-31T13:00:00Z"));
    expect(await teaser()).toBeNull();
  });

  it("hides rather than breaking the page when the database errors", async () => {
    replies.taken = { data: null, error: { message: "boom" } };
    expect(await teaser()).toBeNull();
    replies.setting = { data: null, error: { message: "boom" } };
    replies.taken = { data: 0, error: null };
    expect(await teaser()).toBeNull();
  });
});
