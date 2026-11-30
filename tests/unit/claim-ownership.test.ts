import { describe, expect, it } from "vitest";
import {
  canContinueFromCookie,
  codesMatch,
  displayCode,
  newOwnershipCode,
  normaliseCode,
  OWNERSHIP_CODE_PATTERN,
  ownershipFor,
} from "@/lib/vendor-journey/ownership";

const verified = (email: string) => ({ email, emailVerified: true });

describe("who may continue a draft from the claim-link cookie", () => {
  it("self drafts: whoever holds the cookie", () => {
    expect(canContinueFromCookie({ origin: "self", email: null }, { emailVerified: false })).toBe(true);
  });
  it("prepared drafts with an email: only that verified address", () => {
    const row = { origin: "assisted" as const, email: "Jess@Studio.com.au" };
    expect(canContinueFromCookie(row, verified("jess@studio.com.au"))).toBe(true);
    expect(canContinueFromCookie(row, verified("someone@else.com"))).toBe(false);
    expect(canContinueFromCookie(row, { email: "jess@studio.com.au", emailVerified: false })).toBe(false);
  });
  it("prepared drafts without an email: any verified account, never an unverified one", () => {
    const row = { origin: "assisted" as const, email: null };
    expect(canContinueFromCookie(row, verified("owner@gmail.com"))).toBe(true);
    expect(canContinueFromCookie(row, { email: "owner@gmail.com", emailVerified: false })).toBe(false);
    expect(canContinueFromCookie(row, { email: "", emailVerified: true })).toBe(false);
  });
});

describe("how ownership is proven", () => {
  it("matching verified email: verified at claim time, no code", () => {
    const o = ownershipFor({ origin: "assisted", email: "jess@studio.com.au" }, " JESS@studio.com.au ", new Date("2026-12-01T00:00:00Z"));
    expect(o).toEqual({ method: "email_match", verifiedAt: "2026-12-01T00:00:00.000Z", code: null });
  });
  it("no email: a channel code, not verified", () => {
    const o = ownershipFor({ origin: "assisted", email: null }, "owner@gmail.com");
    expect(o.method).toBe("channel_code");
    expect(o.verifiedAt).toBeNull();
    expect(o.code).toMatch(OWNERSHIP_CODE_PATTERN);
  });
  it("an email-bound draft can never be claimed by another email", () => {
    expect(() => ownershipFor({ origin: "assisted", email: "jess@studio.com.au" }, "imposter@gmail.com")).toThrow();
  });
});

describe("ownership codes", () => {
  it("are 6 unambiguous characters the database accepts", () => {
    const codes = new Set(Array.from({ length: 500 }, newOwnershipCode));
    expect(codes.size).toBeGreaterThan(490);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
  it("match what people actually type back", () => {
    expect(displayCode("K7M2PQ")).toBe("EV-K7M2PQ");
    expect(normaliseCode("ev-k7m2pq")).toBe("K7M2PQ");
    expect(normaliseCode(" k7 m2 pq ")).toBe("K7M2PQ");
    expect(normaliseCode("EVABCD")).toBe("EVABCD"); // a code that starts with EV stays whole
    expect(codesMatch("EV-k7m2pq", "K7M2PQ")).toBe(true);
    expect(codesMatch("K7M2PR", "K7M2PQ")).toBe(false);
    expect(codesMatch("K7M2PQ", null)).toBe(false);
    expect(codesMatch("", "K7M2PQ")).toBe(false);
  });
});

describe("ownership card on the finish page", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { OwnershipCodeCard } = await import("@/components/vendor-journey/ownership-card");
  const html = (p: { code: string | null; verified: boolean; rejected: boolean }) => renderToStaticMarkup(createElement(OwnershipCodeCard, p));

  it("shows the code and where to send it while waiting", () => {
    const out = html({ code: "K7M2PQ", verified: false, rejected: false });
    expect(out).toContain("EV-K7M2PQ");
    expect(out).toContain("Instagram or Facebook");
    expect(out).toContain("address on your website");
  });
  it("never shows the code once verified or rejected", () => {
    expect(html({ code: "K7M2PQ", verified: true, rejected: false })).not.toContain("K7M2PQ");
    const rejected = html({ code: "K7M2PQ", verified: false, rejected: true });
    expect(rejected).not.toContain("K7M2PQ");
    expect(rejected).toContain("stays private");
  });
});
