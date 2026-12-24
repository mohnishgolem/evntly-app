import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { recordError, updateSession } = vi.hoisted(() => ({ recordError: vi.fn(), updateSession: vi.fn() }));
vi.mock("@/lib/error-report", () => ({ recordError }));
vi.mock("@/lib/supabase/middleware", () => ({ updateSession }));

import { onRequestError } from "@/instrumentation";
import { proxy } from "@/proxy";

describe("paths ending in a backslash (production 500s, 24 Dec 2026)", () => {
  beforeEach(() => {
    updateSession.mockReset().mockRejectedValue(new Error("reached the page"));
  });
  const get = (url: string, method = "GET") => proxy(new NextRequest(url, { method }));

  it.each([
    ["/plan%5C", "/plan"],
    ["/plan%5c", "/plan"],
    ["/become-a-vendor%5C%5C", "/become-a-vendor"],
    ["/privacy-policy%5C/", "/privacy-policy"],
    ["/%5C", "/"],
    ["/plan%5C?src=facebook_group", "/plan?src=facebook_group"],
  ])("%s redirects to %s", async (from, to) => {
    const res = await get(`https://evntlyapp.com${from}`);
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe(`https://evntlyapp.com${to}`);
  });

  it("never redirects to another site", async () => {
    for (const path of ["//evil.example%5C", "/%5Cevil.example%5C", "/%5C%5Cevil.example%5C"]) {
      const res = await get(`https://evntlyapp.com${path}`);
      const to = new URL(res.headers.get("location")!);
      expect(to.host).toBe("evntlyapp.com");
      // Next.js may send only the path, so that must be safe by itself too.
      expect(new URL(to.pathname, "https://evntlyapp.com").host).toBe("evntlyapp.com");
    }
  });

  it("leaves normal paths, and posts, alone", async () => {
    await expect(get("https://evntlyapp.com/plan")).rejects.toThrow("reached the page");
    await expect(get("https://evntlyapp.com/a%5Cb")).rejects.toThrow("reached the page");
    await expect(get("https://evntlyapp.com/plan%5C", "POST")).rejects.toThrow("reached the page");
  });
});

describe("Server Actions refused for their origin (1d3d8fb98ab66cc7)", () => {
  beforeEach(() => {
    recordError.mockReset();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
  });
  afterEach(() => vi.unstubAllEnvs());

  const report = async (origin?: string, message = "Invalid Server Actions request.") => {
    await onRequestError(
      new Error(message),
      { path: "/", method: "POST", headers: origin === undefined ? {} : { origin } },
      { routerKind: "App Router", routePath: "/", routeType: "action", renderSource: "react-server-components", revalidateReason: undefined, renderType: "dynamic" } as Parameters<typeof onRequestError>[2]
    );
    return recordError.mock.calls.length;
  };

  it.each(["https://www.evntlyapp.com", "https://evil.example", "https://evntlyapp.com.evil.example"])("doesn't alert for %s", async (origin) => {
    expect(await report(origin)).toBe(0);
  });

  it.each(["https://evntlyapp.com", "https://evntly-tau.vercel.app", "null", undefined])("still alerts for %s", async (origin) => {
    expect(await report(origin)).toBe(1);
  });

  it("still alerts for any other error from another site", async () => {
    expect(await report("https://evil.example", "Something broke")).toBe(1);
  });
});
