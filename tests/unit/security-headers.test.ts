import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("security headers", () => {
  it("sends anti-clickjacking, CSP and transport headers on every route", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*")!;
    const h = Object.fromEntries(all.headers.map((x) => [x.key, x.value]));
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["Content-Security-Policy"]).toContain("base-uri 'self'");
    expect(h["Content-Security-Policy"]).toContain("object-src 'none'");
    expect(h["Content-Security-Policy"]).toContain("form-action 'self'");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Strict-Transport-Security"]).toMatch(/max-age=\d{8}/);
  });

  it("never sends a quote link on as a Referer, and keeps it out of search", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.findIndex((r) => r.source === "/:path*");
    const q = rules.findIndex((r) => r.source === "/q/:path*");
    // Later rules win for the same header.
    expect(q).toBeGreaterThan(all);
    const h = Object.fromEntries(rules[q].headers.map((x) => [x.key, x.value]));
    expect(h["Referrer-Policy"]).toBe("no-referrer");
    expect(h["X-Robots-Tag"]).toBe("noindex, nofollow");
    // Never stored by a browser or a shared cache.
    expect(h["Cache-Control"]).toMatch(/no-store/);
    expect(h["Cache-Control"]).toMatch(/private/);
  });

  it("renders the quote page per request", () => {
    const src = readFileSync(new URL("../../src/app/q/[token]/page.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/^export const dynamic = "force-dynamic";$/m);
  });
});
