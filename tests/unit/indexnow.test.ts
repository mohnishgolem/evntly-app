import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SITE_URL } from "@/lib/config";
import { categoryPath } from "@/lib/seo";
import {
  changedUrls,
  currentFingerprints,
  INDEXNOW_ENDPOINT,
  INDEXNOW_KEY,
  submitToIndexNow,
  type ListingForIndexNow,
} from "@/lib/indexnow";

const dj = (over: Partial<ListingForIndexNow> = {}): ListingForIndexNow => ({
  id: "11111111-1111-4111-8111-111111111111",
  service_type: "dj",
  name: "DJ Sam",
  bio: "Weddings and parties",
  ...over,
});

describe("IndexNow key file", () => {
  it("is served from public/ with exactly the key", () => {
    const file = readFileSync(join(process.cwd(), "public", `${INDEXNOW_KEY}.txt`), "utf8");
    expect(file).toBe(INDEXNOW_KEY);
    expect(INDEXNOW_KEY).toMatch(/^[a-f0-9]{32}$/);
  });
});

describe("currentFingerprints", () => {
  it("lists the vendor page, its category page and the static pages", () => {
    const pages = currentFingerprints([dj()]);
    expect(pages.has(`${SITE_URL}/vendor/${dj().id}`)).toBe(true);
    expect(pages.has(`${SITE_URL}${categoryPath("dj")}`)).toBe(true);
    expect(pages.has(SITE_URL)).toBe(true);
    // Empty categories are noindex, so they aren't submitted.
    expect(pages.has(`${SITE_URL}${categoryPath("florist")}`)).toBe(false);
  });

  it("changes a listing's and its category's fingerprint only when the listing changes", () => {
    const before = currentFingerprints([dj()]);
    const same = currentFingerprints([dj()]);
    const edited = currentFingerprints([dj({ bio: "Weddings, parties and corporate events" })]);
    const vendor = `${SITE_URL}/vendor/${dj().id}`;
    const category = `${SITE_URL}${categoryPath("dj")}`;
    expect(same.get(vendor)).toBe(before.get(vendor));
    expect(edited.get(vendor)).not.toBe(before.get(vendor));
    expect(edited.get(category)).not.toBe(before.get(category));
    expect(edited.get(SITE_URL)).toBe(before.get(SITE_URL));
  });
});

describe("changedUrls", () => {
  it("sends everything on the first run, then only what changed or was removed", () => {
    const first = currentFingerprints([dj()]);
    expect(changedUrls(first, new Map()).urls.length).toBe(first.size);
    expect(changedUrls(first, first).urls).toEqual([]);

    const gone = currentFingerprints([]);
    const { changed, removed } = changedUrls(gone, first);
    expect(changed).toEqual([]);
    expect(removed).toEqual(expect.arrayContaining([`${SITE_URL}/vendor/${dj().id}`, `${SITE_URL}${categoryPath("dj")}`]));
  });
});

describe("submitToIndexNow", () => {
  it("posts host, key, key location and URLs, and reports acceptance", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    const ok = await submitToIndexNow([`${SITE_URL}/sydney/djs`], fetcher as unknown as typeof fetch);
    expect(ok).toBe(true);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(INDEXNOW_ENDPOINT);
    expect(JSON.parse(init.body)).toEqual({
      host: "evntlyapp.com",
      key: INDEXNOW_KEY,
      keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`,
      urlList: [`${SITE_URL}/sydney/djs`],
    });
  });

  it("treats a rejected key or bad request as not accepted", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
    expect(await submitToIndexNow([SITE_URL], fetcher as unknown as typeof fetch)).toBe(false);
  });

  it("sends nothing when there is nothing to send", async () => {
    const fetcher = vi.fn();
    expect(await submitToIndexNow([], fetcher as unknown as typeof fetch)).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
