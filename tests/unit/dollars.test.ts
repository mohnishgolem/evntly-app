import { describe, expect, it } from "vitest";
import { digitsOnly, parseDollars } from "@/lib/dollars";

describe("parseDollars: prices as vendors type them", () => {
  it("reads $, commas, spaces and cents as whole dollars", () => {
    expect(parseDollars("500")).toBe(500);
    expect(parseDollars("$500")).toBe(500);
    expect(parseDollars("$1,000")).toBe(1000);
    expect(parseDollars(" $ 2,500 ")).toBe(2500);
    expect(parseDollars("800.00")).toBe(800);
    expect(parseDollars("AUD 1200")).toBe(1200);
  });
  it("empty stays empty; words are refused", () => {
    expect(parseDollars("")).toBe("");
    expect(parseDollars(undefined)).toBe("");
    expect(parseDollars("$")).toBe("");
    expect(parseDollars("five hundred")).toBeNull();
    expect(parseDollars("500-1000")).toBeNull();
    expect(parseDollars("-5")).toBeNull();
  });
  it("the field keeps digits only as they type", () => {
    expect(digitsOnly("$1,500")).toBe("1500");
    expect(digitsOnly("abc")).toBe("");
  });
});

describe("quote details form (regression: absent fields are empty, not errors)", async () => {
  const { quoteProfileSchema, DOLLARS_HINT } = await import("@/lib/quote-profile-schema");
  const base = { providerId: "p1", services: "Arbours\nFlorals\nSignage", needs: "Date, venue and guests", replyHours: "24", display: "quote" };
  it("saves with no starting-price field on the page", () => {
    const r = quoteProfileSchema.safeParse({ ...base, rangeMin: "1777", rangeMax: "4333" });
    expect(r.success && r.data.priceFrom).toBe("");
    expect(r.success && r.data.rangeMin).toBe(1777);
  });
  it("reads $ and commas, refuses words with a plain message", () => {
    expect(quoteProfileSchema.safeParse({ ...base, display: "from", priceFrom: "$1,500" }).data?.priceFrom).toBe(1500);
    const bad = quoteProfileSchema.safeParse({ ...base, rangeMin: "lots" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe(DOLLARS_HINT);
  });
});
