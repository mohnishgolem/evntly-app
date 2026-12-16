// A/B test (Dec 2026): a short /become-a-vendor (one screen, one button
// straight into the builder) against the long page. Each visitor gets one
// arm for 30 days in a first-party cookie, set by the proxy before the page
// renders so there is no flicker. ?v=short or ?v=long picks an arm (QA,
// sharing a specific version) and sticks. Search engines and link previews
// always get the long page, which stays the canonical one.
//
// Measured without new columns: clicks on the short page record vendor_cta
// with a `short_` detail (short_hero), the long page keeps hero / how /
// sticky; builder_started and later steps join on visitor_id. Each arm's
// visits are half of the vendor_landing page views (random assignment).
//
// VENDOR_LANDING_TEST=off stops the test: everyone gets the long page.

export const LANDING_ARM_COOKIE = "evntly_bav";
export const LANDING_ARM_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export type LandingArm = "short" | "long";

// Named crawlers and preview fetchers, plus a standalone "bot" word (so a
// phone brand like CUBOT doesn't count). In-app browsers (FBAN, Instagram)
// don't match.
const BOT = /\bbot\b|googlebot|bingbot|applebot|duckduckbot|yandex|baiduspider|slurp|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|whatsapp|facebookexternalhit|embedly|ahrefs|semrush|crawler|spider|lighthouse|headless/i;

export function isLandingArm(v: unknown): v is LandingArm {
  return v === "short" || v === "long";
}

export function landingTestOn(env: string | undefined = process.env.VENDOR_LANDING_TEST): boolean {
  return env !== "off";
}

/**
 * The arm for this request and whether the cookie needs (re)setting.
 * `random` is a number in [0, 1) (injected for tests).
 */
export function chooseLandingArm(input: {
  cookie: string | undefined;
  param: string | null;
  userAgent: string | null;
  testOn: boolean;
  random: number;
}): { arm: LandingArm; set: boolean } {
  if (!input.testOn || BOT.test(input.userAgent ?? "")) return { arm: "long", set: false };
  if (isLandingArm(input.param)) return { arm: input.param, set: input.param !== input.cookie };
  if (isLandingArm(input.cookie)) return { arm: input.cookie, set: false };
  return { arm: input.random < 0.5 ? "short" : "long", set: true };
}

/** vendor_cta detail for a button on the given arm (the long page keeps its old codes). */
export function landingCtaDetail(arm: LandingArm, where: string): string {
  return arm === "short" ? `short_${where}` : where;
}
