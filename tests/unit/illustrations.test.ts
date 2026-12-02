import { describe, expect, it } from "vitest";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { ILLUSTRATIONS } from "@/components/illustration";

describe("3D illustrations", () => {
  it.each(Object.entries(ILLUSTRATIONS))("%s ships as a small WebP in public/", (_name, src) => {
    const file = path.join(process.cwd(), "public", src);
    expect(src.endsWith(".webp")).toBe(true);
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).size).toBeLessThan(60_000);
  });
});
