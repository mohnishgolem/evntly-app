import { describe, expect, it } from "vitest";
import { continuePath, openHandoff, sealHandoff } from "@/lib/vendor-journey/handoff";
import { isVendorJourneyPath, passwordlessVendorSignIn } from "@/lib/vendor-journey/paths";

const env = { DRAFT_HANDOFF_SECRET: "a-long-test-secret-for-handoffs" } as unknown as NodeJS.ProcessEnv;
const T0 = Date.UTC(2026, 11, 2, 9);

describe("draft handoff through the sign-in email", () => {
  it("opens only for the same email, case-insensitive", () => {
    const h = sealHandoff({ token: "tok_123", email: "Jo@Studio.example" }, T0, env)!;
    expect(openHandoff(h, "jo@studio.example", T0, env)).toBe("tok_123");
    expect(openHandoff(h, " JO@STUDIO.EXAMPLE ", T0, env)).toBe("tok_123");
    expect(openHandoff(h, "other@studio.example", T0, env)).toBeNull();
    expect(openHandoff(h, null, T0, env)).toBeNull();
  });

  it("shows neither the token nor the email in the link", () => {
    const h = sealHandoff({ token: "tok_123", email: "jo@studio.example" }, T0, env)!;
    expect(h).not.toMatch(/tok_123|studio/);
    expect(continuePath(h)).toBe(`/become-a-vendor/continue?h=${h}`);
    expect(continuePath(null)).toBe("/become-a-vendor/continue");
    expect(h.length).toBeLessThan(200);
  });

  it("expires after a day", () => {
    const h = sealHandoff({ token: "tok_123", email: "jo@studio.example" }, T0, env)!;
    expect(openHandoff(h, "jo@studio.example", T0 + 23 * 3600_000, env)).toBe("tok_123");
    expect(openHandoff(h, "jo@studio.example", T0 + 25 * 3600_000, env)).toBeNull();
  });

  it("rejects tampering, another key, junk, and is off without a key", () => {
    const h = sealHandoff({ token: "tok_123", email: "jo@studio.example" }, T0, env)!;
    const flipped = h.slice(0, -2) + (h.endsWith("A") ? "B" : "A") + h.slice(-1);
    expect(openHandoff(flipped, "jo@studio.example", T0, env)).toBeNull();
    expect(openHandoff(h, "jo@studio.example", T0, { DRAFT_HANDOFF_SECRET: "a-different-secret-entirely" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    for (const junk of ["", "1", "2abc", "1" + "A".repeat(500), 42, null]) expect(openHandoff(junk, "jo@studio.example", T0, env)).toBeNull();
    expect(sealHandoff({ token: "tok_123", email: "jo@studio.example" }, T0, {} as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe("journey paths", () => {
  it("returns vendors to the journey but never to a secret-token URL", () => {
    expect(isVendorJourneyPath("/become-a-vendor/continue?h=x")).toBe(true);
    expect(isVendorJourneyPath("/become-a-vendor/save")).toBe(true);
    expect(isVendorJourneyPath("/become-a-vendor/claim/abc")).toBe(false);
    expect(isVendorJourneyPath("/become-a-vendor/resume/abc")).toBe(false);
    expect(isVendorJourneyPath("/become-a-vendor")).toBe(false);
    expect(isVendorJourneyPath("/admin")).toBe(false);
  });

  it("passwordless sign-in is off until switched on", () => {
    expect(passwordlessVendorSignIn({} as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(passwordlessVendorSignIn({ PASSWORDLESS_VENDOR_SIGNIN: "on" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });
});

describe("one vendor entry point", () => {
  it("leads to the builder keeping only clean link tags", async () => {
    const { builderPath, tagsFromNext, singleVendorEntry } = await import("@/lib/vendor-journey/paths");
    expect(builderPath(null)).toBe("/become-a-vendor/start");
    expect(builderPath({ src: "meta_ads", utm_content: "b_dj", evil: "x" })).toBe("/become-a-vendor/start?src=meta_ads&utm_content=b_dj");
    expect(builderPath({ src: "<script>", ref: ["ABC123", "x"] })).toBe("/become-a-vendor/start?ref=ABC123");
    expect(builderPath(tagsFromNext("/founding-vendors/claim?src=instagram_dm&claim=1"))).toBe("/become-a-vendor/start?src=instagram_dm");
    expect(tagsFromNext(undefined)).toBeNull();
    expect(singleVendorEntry({} as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(singleVendorEntry({ SINGLE_VENDOR_ENTRY: "off" } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});
