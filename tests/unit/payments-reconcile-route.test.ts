import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";

// The 5-minute payment sweep: only pg_cron (holding the shared secret) may
// run it, and it does nothing while Stripe isn't configured.

let stripeConfigured = true;
const reconcile = vi.fn(async () => ({ checked: 2, funded: 1, processing: 0, failed: 0, webhook_missing: 0 }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => fakeSupabase({ results: { app_settings: { data: { value: "s3cret" } } } }).client,
}));
vi.mock("@/lib/payments/stripe", () => ({ getStripe: () => (stripeConfigured ? {} : null) }));
vi.mock("@/lib/payments/server", () => ({ reconcilePendingPayments: reconcile }));

const { POST } = await import("@/app/api/cron/payments-reconcile/route");
const request = (auth?: string) =>
  new Request("https://evntlyapp.com/api/cron/payments-reconcile", {
    method: "POST",
    headers: auth ? { authorization: auth } : {},
  }) as never;

beforeEach(() => {
  stripeConfigured = true;
  reconcile.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("POST /api/cron/payments-reconcile", () => {
  it.each([undefined, "Bearer wrong", "Bearer s3cre", "s3cret-but-longer"])("refuses %s", async (auth) => {
    const res = await POST(request(auth));
    expect(res.status).toBe(401);
    expect(reconcile).not.toHaveBeenCalled();
  });

  it("runs the sweep with the cron secret", async () => {
    const res = await POST(request("Bearer s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ checked: 2, funded: 1 });
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it("skips while Stripe isn't configured", async () => {
    stripeConfigured = false;
    const res = await POST(request("Bearer s3cret"));
    expect(await res.json()).toEqual({ skipped: "stripe not configured" });
    expect(reconcile).not.toHaveBeenCalled();
  });
});
