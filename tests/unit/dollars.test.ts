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
