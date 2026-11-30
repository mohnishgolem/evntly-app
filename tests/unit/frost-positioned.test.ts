import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The `frost` utility (globals.css) draws its blur on an absolutely positioned
// ::before. If the element is `static` at any breakpoint, that layer escapes to
// the viewport and frosts the whole page. On 30 Nov 2026 this hid the vendor
// sign-up form on desktop behind what looked like a pop-up ("md:static" on the
// wizard's button bar).

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx|ts)$/.test(name) ? [path] : [];
  });
}

describe("frost elements stay positioned", () => {
  it("never combines `frost` with a static position", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(join(process.cwd(), "src"))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/["'`]([^"'`]*\bfrost\b[^"'`]*)["'`]/g)) {
        if (/(^|\s)([a-z0-9]+:)*static(\s|$)/.test(match[1])) offenders.push(`${file}: ${match[1].slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
