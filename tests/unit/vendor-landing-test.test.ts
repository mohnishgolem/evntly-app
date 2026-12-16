import { describe, expect, it } from "vitest";
import { chooseLandingArm, landingCtaDetail, landingTestOn } from "@/lib/vendor-landing-test";

const base = { cookie: undefined, param: null, userAgent: "Mozilla/5.0 (iPhone)", testOn: true, random: 0.2 };

describe("vendor landing A/B test", () => {
  it("assigns a new visitor at random and sets the cookie", () => {
    expect(chooseLandingArm({ ...base, random: 0.2 })).toEqual({ arm: "short", set: true });
    expect(chooseLandingArm({ ...base, random: 0.7 })).toEqual({ arm: "long", set: true });
  });

  it("keeps a returning visitor's arm", () => {
    expect(chooseLandingArm({ ...base, cookie: "long", random: 0.1 })).toEqual({ arm: "long", set: false });
    expect(chooseLandingArm({ ...base, cookie: "short", random: 0.9 })).toEqual({ arm: "short", set: false });
  });

  it("lets ?v= pick an arm, and remembers it", () => {
    expect(chooseLandingArm({ ...base, cookie: "long", param: "short" })).toEqual({ arm: "short", set: true });
    expect(chooseLandingArm({ ...base, cookie: "short", param: "short" })).toEqual({ arm: "short", set: false });
    expect(chooseLandingArm({ ...base, cookie: "short", param: "weird" })).toEqual({ arm: "short", set: false });
  });

  it("gives search engines and link previews the long page, without a cookie", () => {
    for (const ua of ["Googlebot/2.1", "facebookexternalhit/1.1", "bingbot", "Twitterbot preview"]) {
      expect(chooseLandingArm({ ...base, userAgent: ua, random: 0.1 })).toEqual({ arm: "long", set: false });
    }
  });

  it("doesn't mistake phones or in-app browsers for bots", () => {
    for (const ua of ["Mozilla/5.0 (Linux; Android 13; CUBOT KingKong) Mobile", "Mozilla/5.0 (iPhone) Instagram 357.0", "Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/489.0]"]) {
      expect(chooseLandingArm({ ...base, userAgent: ua, random: 0.1 })).toEqual({ arm: "short", set: true });
    }
  });

  it("is off with VENDOR_LANDING_TEST=off: everyone gets the long page", () => {
    expect(landingTestOn("off")).toBe(false);
    expect(landingTestOn(undefined)).toBe(true);
    expect(chooseLandingArm({ ...base, testOn: false, cookie: "short", param: "short" })).toEqual({ arm: "long", set: false });
  });

  it("tags short-page clicks so the arms can be told apart (and fit the detail rule)", () => {
    expect(landingCtaDetail("short", "hero")).toBe("short_hero");
    expect(landingCtaDetail("long", "hero")).toBe("hero");
    expect(/^[a-z0-9_]{1,40}$/.test(landingCtaDetail("short", "help"))).toBe(true);
  });
});
