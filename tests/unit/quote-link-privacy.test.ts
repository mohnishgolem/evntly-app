import { describe, expect, it, vi } from "vitest";

// Quote link tokens never reach web analytics: /q/<token> and sign-in pages
// returning to one are recorded as /q/*.
vi.mock("@vercel/analytics/next", () => ({ Analytics: () => null }));
const { redactAnalyticsEvent } = await import("@/components/site-analytics");

const token = "Zx9_" + "k".repeat(39);

describe("analytics redaction", () => {
  it("records quote pages as /q/*", () => {
    expect(redactAnalyticsEvent({ type: "pageview", url: `https://evntlyapp.com/q/${token}` })).toEqual({ type: "pageview", url: "https://evntlyapp.com/q/*" });
  });
  it("redacts the return path on sign-in pages", () => {
    const out = redactAnalyticsEvent({ type: "pageview", url: `https://evntlyapp.com/signup?next=%2Fq%2F${token}` });
    expect(out.url).toBe("https://evntlyapp.com/signup?next=%2Fq%2F*");
    expect(out.url).not.toContain(token);
  });
  it("leaves every other page alone", () => {
    expect(redactAnalyticsEvent({ type: "event", url: "https://evntlyapp.com/vendor/abc?src=share_qr" }).url).toBe("https://evntlyapp.com/vendor/abc?src=share_qr");
  });
});
