import { describe, expect, it } from "vitest";
import { movePortfolioItemTo } from "@/lib/portfolio-order";

// 11 Dec 2026: a vendor asked to drag photos into order, not only tap arrows.

describe("movePortfolioItemTo (drag to reorder)", () => {
  const ids = ["a", "b", "c", "d"];

  it("takes a photo out and puts it at the target position", () => {
    expect(movePortfolioItemTo(ids, "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(movePortfolioItemTo(ids, "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(movePortfolioItemTo(ids, "b", 3)).toEqual(["a", "c", "d", "b"]);
    expect(movePortfolioItemTo(ids, "c", 1)).toEqual(["a", "c", "b", "d"]);
  });

  it("clamps targets past either end", () => {
    expect(movePortfolioItemTo(ids, "b", -5)).toEqual(["b", "a", "c", "d"]);
    expect(movePortfolioItemTo(ids, "b", 99)).toEqual(["a", "c", "d", "b"]);
  });

  it("returns an unchanged copy for an unknown photo or the same position", () => {
    const same = movePortfolioItemTo(ids, "b", 1);
    expect(same).toEqual(ids);
    expect(same).not.toBe(ids);
    expect(movePortfolioItemTo(ids, "zz", 0)).toEqual(ids);
  });
});
