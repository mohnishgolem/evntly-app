import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";

// Admin → Vendors: the QUOTE_LINKS=pilot tick. Admins with MFA only; the
// pilot list is service-role only, and every change is audited.

let admin: ReturnType<typeof fakeSupabase>;
let adminSession: { session: { user: { id: string } } | null; admin: boolean; mfa: string };
vi.mock("@/lib/data/user", () => ({ getAdminSession: async () => adminSession }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeSupabase({}).client }));
vi.mock("@/lib/email", () => ({ notify: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { setQuoteLinkPilot } = await import("@/lib/actions/admin");
const ADMIN = { id: "00000000-0000-4000-8000-00000000000a" };

beforeEach(() => {
  adminSession = { session: { user: ADMIN }, admin: true, mfa: "ok" };
  admin = fakeSupabase({ results: { service_providers: { data: { status: "approved", is_demo: false } } } });
});

describe("setQuoteLinkPilot", () => {
  it("needs an admin with MFA", async () => {
    adminSession = { session: { user: ADMIN }, admin: true, mfa: "needs_verify" };
    expect(await setQuoteLinkPilot("v1", true)).toEqual({ error: "Not authorized." });
    adminSession = { session: { user: { id: "u" } }, admin: false, mfa: "ok" };
    expect(await setQuoteLinkPilot("v1", true)).toEqual({ error: "Not authorized." });
    expect(admin.writes).toHaveLength(0);
  });

  it("adds a live listing and its audit row in one call, recording who did it", async () => {
    expect(await setQuoteLinkPilot("v1", true)).toEqual({ success: true });
    expect(admin.client.rpc).toHaveBeenCalledWith("admin_set_quote_link_pilot", { p_vendor_id: "v1", p_in_pilot: true, p_admin: ADMIN.id });
    // No separate table writes that could leave a pilot change without its audit row.
    expect(admin.writes).toHaveLength(0);
  });

  it("refuses sample and unapproved listings; removing always works", async () => {
    admin = fakeSupabase({ results: { service_providers: { data: { status: "approved", is_demo: true } } } });
    expect((await setQuoteLinkPilot("v1", true))?.error).toMatch(/live, non-sample/);
    admin = fakeSupabase({ results: { service_providers: { data: { status: "pending_review", is_demo: false } } } });
    expect((await setQuoteLinkPilot("v1", true))?.error).toMatch(/live, non-sample/);
    expect(admin.client.rpc).not.toHaveBeenCalled();
    expect(await setQuoteLinkPilot("v1", false)).toEqual({ success: true });
    expect(admin.client.rpc).toHaveBeenCalledWith("admin_set_quote_link_pilot", { p_vendor_id: "v1", p_in_pilot: false, p_admin: ADMIN.id });
  });

  it("tells the admin when the change (and so its audit row) failed", async () => {
    admin = fakeSupabase({
      results: { service_providers: { data: { status: "approved", is_demo: false } }, "rpc:admin_set_quote_link_pilot": { data: null, error: { message: "audit insert failed" } } },
    });
    const res = await setQuoteLinkPilot("v1", true);
    expect(res).not.toHaveProperty("success");
    expect(res?.error).toMatch(/nothing was changed or logged/);
  });
});
