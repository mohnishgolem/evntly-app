import { beforeEach, expect, it, vi } from "vitest";

const calls: unknown[][] = [];
const chain = {
  from: (...a: unknown[]) => (calls.push(["from", ...a]), chain),
  update: (...a: unknown[]) => (calls.push(["update", ...a]), chain),
  eq: (...a: unknown[]) => (calls.push(["eq", ...a]), chain),
  is: (...a: unknown[]) => (calls.push(["is", ...a]), Promise.resolve({ error: null })),
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => chain }));

const { recordApplicationCampaign } = await import("@/lib/founding/record-campaign");

beforeEach(() => {
  calls.length = 0;
});

it("records a valid tag once, without overwriting an existing one", async () => {
  await recordApplicationCampaign("app-1", "w-jane-a1b2c3");
  expect(calls).toEqual([
    ["from", "beta_applications"],
    ["update", { campaign: "w-jane-a1b2c3" }],
    ["eq", "id", "app-1"],
    ["is", "campaign", null],
  ]);
});

it("ignores missing ids and tags that aren't clean campaign tags", async () => {
  await recordApplicationCampaign(null, "w-jane-a1b2c3");
  await recordApplicationCampaign("app-1", null);
  await recordApplicationCampaign("app-1", "someone@example.com");
  await recordApplicationCampaign("app-1", "Reel A");
  expect(calls).toEqual([]);
});
