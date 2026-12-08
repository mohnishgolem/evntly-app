import { describe, expect, it } from "vitest";
import { abnBlankOrValid, abnLooksWrong, formatAbn, isValidAbn, normalizeAbn } from "@/lib/abn";

describe("ABN validation", () => {
  it("accepts real ABNs with or without spaces", () => {
    // ATO's published example and Evntly's own ABN.
    expect(isValidAbn("51 824 753 556")).toBe(true);
    expect(isValidAbn("49193658959")).toBe(true);
  });

  it("rejects bad checksums and wrong lengths", () => {
    expect(isValidAbn("51 824 753 557")).toBe(false);
    expect(isValidAbn("1234567890")).toBe(false);
    expect(isValidAbn("abcdefghijk")).toBe(false);
    expect(isValidAbn("")).toBe(false);
  });

  it("treats a blank ABN as fine (it's optional) but still checks one that's typed", () => {
    expect(abnBlankOrValid("")).toBe(true);
    expect(abnBlankOrValid("   ")).toBe(true);
    expect(abnBlankOrValid(null)).toBe(true);
    expect(abnBlankOrValid("51 824 753 556")).toBe(true);
    expect(abnBlankOrValid("51 824 753 557")).toBe(false);
    expect(abnBlankOrValid("123")).toBe(false);
  });

  it("only flags an ABN as wrong once it can't be half-typed", () => {
    expect(abnLooksWrong("5182")).toBe(false);
    expect(abnLooksWrong("")).toBe(false);
    expect(abnLooksWrong("51 824 753 556")).toBe(false);
    expect(abnLooksWrong("51 824 753 557")).toBe(true);
    expect(abnLooksWrong("51a")).toBe(true);
  });

  it("normalises and formats", () => {
    expect(normalizeAbn(" 51 824 753 556 ")).toBe("51824753556");
    expect(normalizeAbn("  ")).toBeNull();
    expect(formatAbn("51824753556")).toBe("51 824 753 556");
  });
});
