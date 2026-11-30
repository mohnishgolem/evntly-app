import { describe, expect, it } from "vitest";
import {
  canContinueFromCookie,
  newOwnershipCode,
  normaliseCode,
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

describe("ownership codes", () => {
  it("are 6 unambiguous characters the database accepts", () => {
    const codes = new Set(Array.from({ length: 500 }, newOwnershipCode));
    expect(codes.size).toBeGreaterThan(490);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
  it("match what people actually type back", () => {
    expect(normaliseCode("ev-k7m2pq")).toBe("K7M2PQ");
    expect(normaliseCode(" k7 m2 pq ")).toBe("K7M2PQ");
    expect(normaliseCode("EVABCD")).toBe("EVABCD"); // a code that starts with EV stays whole
  });
  it("the code message names the claiming account, masked", async () => {
    const { maskEmail } = await import("@/lib/vendor-journey/ownership");
    expect(maskEmail("jess@gmail.com")).toBe("j***@gmail.com");
    expect(maskEmail("")).toBe("an account");
    expect(maskEmail("not-an-email")).toBe("an account");
  });
});

describe("ownership card on the finish page", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { OwnershipCodeCard } = await import("@/components/vendor-journey/ownership-card");
  const { codeMessage } = await import("@/components/vendor-journey/admin-draft-tools");
  type Props = Parameters<typeof OwnershipCodeCard>[0];
  const html = (p: Props) => renderToStaticMarkup(createElement(OwnershipCodeCard, p));

  it("channel code: asks for the code we send to the business's channel, never shows one", () => {
    const out = html({ method: "channel_code", verified: false, rejected: false });
    expect(out).toContain("Instagram or Facebook");
    expect(out).toContain('name="code"');
    expect(out).not.toMatch(/EV-[A-HJ-NP-Z2-9]{6}/);
  });
  it("locked after too many tries: no form", () => {
    expect(html({ method: "channel_code", verified: false, rejected: false, locked: true })).not.toContain('name="code"');
  });
  it("published email: tells them we're checking, no action needed", () => {
    expect(html({ method: "email_review", verified: false, rejected: false })).toContain("checking your email");
  });
  it("verified and rejected states", () => {
    expect(html({ method: "channel_code", verified: true, rejected: false })).toContain("confirmed");
    expect(html({ method: "channel_code", verified: false, rejected: true })).toContain("stays private");
  });
  it("the admin's message carries the code, the masked claimant, the expiry and a do-not-share warning", () => {
    const m = codeMessage("Rosalia Studio", "K7M2PQ", "j***@gmail.com");
    expect(m).toContain("EV-K7M2PQ");
    expect(m).toContain("evntlyapp.com");
    expect(m).toContain("claimed by j***@gmail.com");
    expect(m).toContain("72 hours");
    expect(m).toMatch(/never send it to anyone/i);
    expect(m).toMatch(/not me/);
  });
});
