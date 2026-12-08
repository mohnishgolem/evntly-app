import { describe, expect, it } from "vitest";
import {
  CUSTOMER_SOURCE_COOKIE,
  customerCookieValueToSet,
  customerTagFromNext,
  customerTagFromParams,
  customerTagFromUrl,
  decodeCustomerTag,
  encodeCustomerTag,
  isCustomerPath,
  withCustomerTag,
} from "@/lib/customer-source";

// Per-post attribution for customers: a Facebook group post links to
// /plan?src=facebook_group&utm_content=c1, and that tag follows the visitor
// to their account, quote request and booking. First touch wins.

const VENDOR = "d5984a9a-70dc-4e42-a1ce-dcdd2022d1d7";
const url = (path: string) => new URL(path, "https://evntlyapp.com");

describe("customer pages", () => {
  it("covers the pages a customer post links to", () => {
    for (const p of ["/", "/explore", "/plan", "/plan/preview", "/sydney/photographers", `/vendor/${VENDOR}`]) expect(isCustomerPath(p), p).toBe(true);
  });

  it("never covers vendor, founding or account pages", () => {
    for (const p of ["/founding-vendors", "/founding-vendors/claim", "/become-a-vendor", "/become-a-vendor/start", "/vendor-signup", "/dashboard", "/signup", "/vendor-dashboard"])
      expect(isCustomerPath(p), p).toBe(false);
  });
});

describe("customer tag from a link", () => {
  it("reads the source and the post tag", () => {
    expect(customerTagFromUrl(url("/plan?src=facebook_group&utm_content=c1"))).toEqual({ source: "facebook_group", campaign: "c1" });
    expect(customerTagFromUrl(url("/?src=facebook_group&utm_content=rb1"))).toEqual({ source: "facebook_group", campaign: "rb1" });
    expect(customerTagFromUrl(url(`/vendor/${VENDOR}?src=facebook_group&utm_content=w1`))).toEqual({ source: "facebook_group", campaign: "w1" });
  });

  it("drops the full stop Messenger glues onto a pasted link", () => {
    expect(customerTagFromUrl(url("/explore?src=facebook_group&utm_content=p1."))).toEqual({ source: "facebook_group", campaign: "p1" });
  });

  it("keeps the source when the post tag is missing or unsafe", () => {
    expect(customerTagFromUrl(url("/plan?src=facebook_group"))).toEqual({ source: "facebook_group", campaign: null });
    expect(customerTagFromUrl(url("/plan?src=facebook_group&utm_content=%3Cscript%3E"))).toEqual({ source: "facebook_group", campaign: null });
    expect(customerTagFromUrl(url(`/plan?src=facebook_group&utm_content=${"a".repeat(41)}`))).toEqual({ source: "facebook_group", campaign: null });
  });

  it("ignores unknown sources, untagged links and non-customer pages", () => {
    expect(customerTagFromUrl(url("/plan?src=evil"))).toBeNull();
    expect(customerTagFromUrl(url("/plan?utm_content=c1"))).toBeNull();
    // Only an explicit ?src= counts on customer pages (utm_source/medium and ?ref stay founding-only).
    expect(customerTagFromUrl(url("/explore?utm_source=meta&utm_medium=paid&utm_content=c1"))).toBeNull();
    expect(customerTagFromUrl(url("/?ref=abcd1234"))).toBeNull();
    expect(customerTagFromUrl(url("/plan"))).toBeNull();
    expect(customerTagFromUrl(url("/founding-vendors?src=facebook_group&utm_content=c1"))).toBeNull();
  });

  it("leaves a vendor's Share profile and quote links to share attribution", () => {
    for (const src of ["share_story", "share_link", "share_qr", "quote_link"]) expect(customerTagFromUrl(url(`/vendor/${VENDOR}?src=${src}`))).toBeNull();
  });

  it("reads the same tags from the page-view beacon's params", () => {
    expect(customerTagFromParams({ src: "facebook_group", utm_content: "c2" })).toEqual({ source: "facebook_group", campaign: "c2" });
    expect(customerTagFromParams({ src: "share_qr" })).toBeNull();
    expect(customerTagFromParams(null)).toBeNull();
  });
});

describe("the cookie", () => {
  it("is first-party, named for customers, and holds only the tag", () => {
    expect(CUSTOMER_SOURCE_COOKIE).toBe("evntly_cust_src");
    expect(encodeCustomerTag({ source: "facebook_group", campaign: "c1" })).toBe("facebook_group:c1");
    expect(encodeCustomerTag({ source: "facebook_group", campaign: null })).toBe("facebook_group");
    expect(decodeCustomerTag("facebook_group:c1")).toEqual({ source: "facebook_group", campaign: "c1" });
    expect(decodeCustomerTag("facebook_group")).toEqual({ source: "facebook_group", campaign: null });
  });

  it("refuses anything that isn't a known source and a safe tag", () => {
    for (const bad of [undefined, "", "evil", "evil:c1", "facebook_group:C1!", "facebook_group:c1:x", "share_qr"]) expect(decodeCustomerTag(bad), String(bad)).toBeNull();
  });

  it("keeps the first post that brought the visitor (first touch wins)", () => {
    const first = { source: "facebook_group", campaign: "c1" } as const;
    const later = { source: "facebook_group", campaign: "p1" } as const;
    expect(customerCookieValueToSet(undefined, first, false)).toBe("facebook_group:c1");
    expect(customerCookieValueToSet("facebook_group:c1", later, false)).toBeNull();
    // A broken or foreign value doesn't block a real tag.
    expect(customerCookieValueToSet("garbage", later, false)).toBe("facebook_group:p1");
    expect(customerCookieValueToSet(undefined, null, false)).toBeNull();
  });

  it("is never set when the browser asks not to be tracked", () => {
    expect(customerCookieValueToSet(undefined, { source: "facebook_group", campaign: "c1" }, true)).toBeNull();
  });
});

describe("carrying the tag through email confirmation", () => {
  const tag = { source: "facebook_group", campaign: "c1" } as const;

  it("adds the tag to the return path so another browser still knows it", () => {
    expect(withCustomerTag("/dashboard", tag)).toBe("/dashboard?src=facebook_group&utm_content=c1");
    expect(withCustomerTag(`/vendor/${VENDOR}?book=1`, tag)).toBe(`/vendor/${VENDOR}?book=1&src=facebook_group&utm_content=c1`);
    expect(withCustomerTag("/plan#top", { source: "facebook_group", campaign: null })).toBe("/plan?src=facebook_group#top");
  });

  it("never replaces a share link's own source, or anything without a tag", () => {
    const share = `/vendor/${VENDOR}?book=1&src=share_qr`;
    expect(withCustomerTag(share, tag)).toBe(share);
    expect(withCustomerTag("/dashboard", null)).toBe("/dashboard");
  });

  it("reads it back from the return path, same-site paths only", () => {
    expect(customerTagFromNext("/dashboard?src=facebook_group&utm_content=c1")).toEqual(tag);
    expect(customerTagFromNext(`/vendor/${VENDOR}?book=1&src=facebook_group&utm_content=c1`)).toEqual(tag);
    expect(customerTagFromNext(`/vendor/${VENDOR}?book=1&src=share_qr`)).toBeNull();
    expect(customerTagFromNext("//evil.example/?src=facebook_group")).toBeNull();
    expect(customerTagFromNext(null)).toBeNull();
  });
});
