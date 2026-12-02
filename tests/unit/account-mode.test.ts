import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MODE_COOKIE, SWITCH_TARGET, canSwitchMode, modeForPath, parseMode } from "@/lib/account-mode";
import { drawerSections, navRole } from "@/lib/nav";

// The proxy's session refresh, faked: it returns a plain pass-through
// response that forwards the request headers it was given (like the real one).
vi.mock("@/lib/supabase/middleware", async () => {
  const { NextResponse } = await import("next/server");
  return {
    updateSession: async (_req: NextRequest, headers: Headers) => ({
      response: NextResponse.next({ request: { headers } }),
      signedIn: true,
      supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "x" }, error: null }) }) }) }) },
    }),
  };
});
const { proxy } = await import("@/proxy");

describe("navRole with the business/planning mode", () => {
  it("a business account in planning mode gets customer navigation", () => {
    expect(navRole("vendor", true, "planning")).toBe("customer");
    expect(navRole("vendor", true, "business")).toBe("vendor");
    expect(navRole("vendor", true, null)).toBe("vendor");
  });

  it("the mode can never make anyone a vendor or an admin", () => {
    expect(navRole("customer", true, "business")).toBe("customer");
    expect(navRole("admin", true, "planning")).toBe("admin");
    expect(navRole("admin", true, "business")).toBe("admin");
    expect(navRole("vendor", false, "business")).toBe("guest");
    expect(navRole(null, true, "business")).toBe("customer");
  });

  it("only business accounts can switch; admins and customers can't", () => {
    expect(canSwitchMode("vendor")).toBe(true);
    expect(canSwitchMode("customer")).toBe(false);
    expect(canSwitchMode("admin")).toBe(false);
    expect(canSwitchMode(undefined)).toBe(false);
  });

  it("planning mode never shows admin links", () => {
    const hrefs = drawerSections(navRole("vendor", true, "planning")).flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs.some((h) => h.startsWith("/admin"))).toBe(false);
    expect(hrefs).toContain("/dashboard");
  });
});

describe("modeForPath", () => {
  it.each([
    ["/vendor-dashboard", "business"],
    ["/vendor-dashboard/enquiries", "business"],
    ["/dashboard", "planning"],
    ["/dashboard/events/abc", "planning"],
    ["/plan", "planning"],
    ["/saved", "planning"],
    ["/dashboard/settings", null],
    ["/dashboard/settings/notifications", null],
    ["/messages", null],
    ["/", null],
    ["/vendor/abc", null],
    ["/dashboardx", null],
    ["/vendor-dashboardx", null],
  ])("%s → %s", (path, mode) => {
    expect(modeForPath(path)).toBe(mode);
  });

  it("parses only the two values", () => {
    expect(parseMode("planning")).toBe("planning");
    expect(parseMode("business")).toBe("business");
    expect(parseMode("admin")).toBeNull();
    expect(parseMode("")).toBeNull();
  });

  it("switch links open the area that selects the mode", () => {
    expect(modeForPath(SWITCH_TARGET.planning.href)).toBe("planning");
    expect(modeForPath(SWITCH_TARGET.business.href)).toBe("business");
  });
});

describe("proxy sets the mode for the page being opened", () => {
  const session = "sb-test-auth-token=abc";
  const req = (path: string, cookie = session) => new NextRequest(`https://evntlyapp.com${path}`, { headers: { cookie } });
  const forwardedCookie = (res: Response) => res.headers.get("x-middleware-request-cookie") ?? "";

  it("opening the business area selects business, on this render and for later pages", async () => {
    const res = await proxy(req("/vendor-dashboard"));
    expect(res.headers.get("set-cookie") ?? "").toContain(`${MODE_COOKIE}=business`);
    expect(forwardedCookie(res)).toContain(`${MODE_COOKIE}=business`);
  });

  it("opening the planning area selects planning", async () => {
    const res = await proxy(req("/dashboard", `${session}; ${MODE_COOKIE}=business`));
    expect(res.headers.get("set-cookie") ?? "").toContain(`${MODE_COOKIE}=planning`);
  });

  it("shared pages keep the current mode, and an unchanged mode isn't re-set", async () => {
    expect((await proxy(req("/messages"))).headers.get("set-cookie") ?? "").not.toContain(MODE_COOKIE);
    expect((await proxy(req("/vendor-dashboard", `${session}; ${MODE_COOKIE}=business`))).headers.get("set-cookie") ?? "").not.toContain(MODE_COOKIE);
  });

  it("no mode cookie for visitors without a session", async () => {
    const res = await proxy(req("/plan", ""));
    expect(res.headers.get("set-cookie") ?? "").not.toContain(MODE_COOKIE);
  });
});
