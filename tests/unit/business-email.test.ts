import { afterEach, describe, expect, it } from "vitest";
import { businessEmailVerifyEnabled, EMAIL_CODE_PATTERN, hashEmailCode, maskEmail, newEmailCode } from "@/lib/vendor-journey/business-email";

describe("business-email verification helpers", () => {
  afterEach(() => {
    delete process.env.CLAIM_BUSINESS_EMAIL_VERIFY;
  });
  it("is off unless the flag is exactly 'on'", () => {
    expect(businessEmailVerifyEnabled()).toBe(false);
    process.env.CLAIM_BUSINESS_EMAIL_VERIFY = "true";
    expect(businessEmailVerifyEnabled()).toBe(false);
    process.env.CLAIM_BUSINESS_EMAIL_VERIFY = "on";
    expect(businessEmailVerifyEnabled()).toBe(true);
  });
  it("codes are 6 digits and only their hash is stored", () => {
    for (let i = 0; i < 200; i++) expect(newEmailCode()).toMatch(EMAIL_CODE_PATTERN);
    expect(hashEmailCode("123 456")).toBe(hashEmailCode("123-456"));
    expect(hashEmailCode("123456")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashEmailCode("123456")).not.toContain("123456");
  });
  it("masks the mailbox, keeps the public domain", () => {
    expect(maskEmail("hello@rosalia.com.au")).toBe("h•••@rosalia.com.au");
    expect(maskEmail("bad")).toBe("your business email");
  });
});

describe("ownership card offers business email only when trusted", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { OwnershipCodeCard } = await import("@/components/vendor-journey/ownership-card");
  const html = (businessEmail: string | null, locked = false) =>
    renderToStaticMarkup(createElement(OwnershipCodeCard, { method: "channel_code", verified: false, rejected: false, businessEmail, locked }));
  it("shows the option with the masked address", () => {
    expect(html("h•••@rosalia.com.au")).toContain("Email a code to h•••@rosalia.com.au");
  });
  it("hides it when not trusted or locked", () => {
    expect(html(null)).not.toContain("business email");
    expect(html("h•••@rosalia.com.au", true)).not.toContain("Email a code");
  });
});
