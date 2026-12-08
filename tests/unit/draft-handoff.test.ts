import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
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
    const flipped = h.slice(0, -2) + (h.at(-2) === "A" ? "B" : "A") + h.slice(-1);
    expect(flipped).not.toBe(h);
    expect(openHandoff(flipped, "jo@studio.example", T0, env)).toBeNull();
    expect(openHandoff(h, "jo@studio.example", T0, { DRAFT_HANDOFF_SECRET: "a-different-secret-entirely" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    for (const junk of ["", "1", "2abc", "1" + "A".repeat(500), 42, null]) expect(openHandoff(junk, "jo@studio.example", T0, env)).toBeNull();
    expect(sealHandoff({ token: "tok_123", email: "jo@studio.example" }, T0, {} as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe("draft handoff: authentication tag", () => {
  // Semgrep gcm-no-tag-length: a seal made with a SHORT GCM tag (4 bytes,
  // padded to the expected layout) must never open, even with the right key.
  it("refuses a seal whose tag is shorter than 16 bytes", () => {
    const key = Buffer.from(hkdfSync("sha256", "a-long-test-secret-for-handoffs", "evntly", "draft-handoff-v1", 32));
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 4 });
    c.setAAD(Buffer.from("1"));
    const body = Buffer.concat([c.update(JSON.stringify(["tok_forged", "x", Math.floor(T0 / 1000) + 3600]), "utf8"), c.final()]);
    const shortTag = c.getAuthTag();
    const forged = "1" + Buffer.concat([iv, shortTag, Buffer.alloc(12), body]).toString("base64url");
    expect(openHandoff(forged, "jo@studio.example", T0, env)).toBeNull();
    // A genuine seal still opens.
    expect(openHandoff(sealHandoff({ token: "tok_ok", email: "jo@studio.example" }, T0, env)!, "jo@studio.example", T0, env)).toBe("tok_ok");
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
    expect(singleVendorEntry({} as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(singleVendorEntry({ SINGLE_VENDOR_ENTRY: "on" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });
});
