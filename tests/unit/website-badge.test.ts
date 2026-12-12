import { describe, expect, it } from "vitest";
import { websiteBadgeHtml } from "@/lib/website-badge";

describe("websiteBadgeHtml", () => {
  it("is a plain followed link to the vendor's profile", () => {
    const html = websiteBadgeHtml("https://evntlyapp.com/vendor/a445c072-cf11-4e21-b023-db0a0361132d");
    expect(html).toContain('href="https://evntlyapp.com/vendor/a445c072-cf11-4e21-b023-db0a0361132d"');
    expect(html).toContain(">Find us on Evntly</a>");
    // A nofollow link would pass no ranking signal to the profile.
    expect(html).not.toMatch(/nofollow|<script/);
  });

  it("cannot break out of the href", () => {
    const html = websiteBadgeHtml('https://evntlyapp.com/vendor/x"><script>alert(1)</script>');
    expect(html).not.toMatch(/<script|"></);
  });
});
