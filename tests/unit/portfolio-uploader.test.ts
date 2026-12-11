import { describe, expect, it, vi } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// 17 Nov: on phones the separate "Upload" button after the file picker was
// easy to miss. Choosing files now uploads them; the obvious control is one
// full-width "Add photos or videos" button, and several files can be chosen.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/portfolio", () => ({ addPortfolioItem: vi.fn(), deletePortfolioItem: vi.fn(), reorderPortfolio: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));

const { PortfolioUploader } = await import("@/components/portfolio-uploader");

describe("PortfolioUploader", () => {
  const html = renderToStaticMarkup(h(PortfolioUploader, { providerId: "p1", userId: "u1", items: [] }));

  it("shows one obvious add button and no separate Upload step", () => {
    expect(html).toContain("Add photos or videos");
    expect(html).not.toMatch(/>\s*Upload\s*</);
  });

  it("lets vendors pick several photos or clips at once, of the allowed types", () => {
    expect(html).toMatch(/<input[^>]*type="file"[^>]*multiple/);
    expect(html).toContain("image/jpeg");
    expect(html).toContain("video/quicktime");
  });

  it("announces results to screen readers", () => {
    expect(html).toContain('aria-live="polite"');
  });
});

describe("PortfolioUploader photo order", () => {
  const item = (id: string, media_type: "image" | "video") =>
    ({ id, media_type, media_url: `https://x.test/${id}.jpg`, caption: null, sort_order: null }) as never;
  const html = renderToStaticMarkup(
    h(PortfolioUploader, { providerId: "p1", userId: "u1", items: [item("v1", "video"), item("a", "image"), item("b", "image")] })
  );

  it("marks the first photo (not a video) as the cover", () => {
    expect(html.match(/> Cover</g)).toHaveLength(1);
    expect(html).not.toContain("Make photo 2 your cover");
    expect(html).toContain("Make photo 3 your cover");
  });

  it("lets vendors move each photo earlier or later, but not past the ends", () => {
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Move video 1 earlier"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Move photo 3 later"/);
    expect(html).toContain('aria-label="Move photo 2 later"');
  });

  it("explains that the first photo is the cover", () => {
    expect(html).toContain("Your first photo is your cover");
  });

  // 11 Dec: a vendor asked to drag photos into order.
  it("tells vendors they can drag photos, and how on a phone", () => {
    expect(html).toContain("Drag photos to reorder");
    expect(html).toContain("press and hold");
  });

  it("marks each tile for dragging without blocking page scroll or the image's own drag", () => {
    expect(html.match(/data-item-id="(v1|a|b)"/g)).toHaveLength(3);
    expect(html).toContain("cursor-grab");
    expect(html).not.toMatch(/touch-action:\s*none|touch-none/);
    expect(html).toMatch(/<img[^>]*draggable="false"/);
  });

  // QA 11 Dec: video controls fill the tile, so videos can't be picked up
  // (they still move with the arrows). Nothing should suggest they can.
  it("only shows the grab cursor on photos, not videos", () => {
    const tileClass = (id: string) => html.match(new RegExp(`<div data-item-id="${id}" class="([^"]*)"`))?.[1];
    expect(tileClass("a")).toContain("cursor-grab");
    expect(tileClass("v1")).toBeDefined();
    expect(tileClass("v1")).not.toContain("cursor-grab");
  });
});

describe("PortfolioUploader with one photo", () => {
  const html = renderToStaticMarkup(
    h(PortfolioUploader, {
      providerId: "p1",
      userId: "u1",
      items: [{ id: "a", media_type: "image", media_url: "https://x.test/a.jpg", caption: null, sort_order: null } as never],
    })
  );

  it("doesn't offer dragging when there's nothing to reorder", () => {
    expect(html).not.toContain("cursor-grab");
    expect(html).not.toContain("Drag photos");
  });
});
