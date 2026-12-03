import { normalizeAbn } from "./normalize";

// The 100-point qualification score for a researched business. Pure: every
// input is something a person or the engine READ on the business's own
// website (or its official profile), never inferred.
//
//   Sydney service coverage     25
//   Recent business activity    25
//   Category demand in Evntly   20  (fewer live listings = more points)
//   Business legitimacy         15
//   Suitability for Evntly      15
//
// Grade A ≥ 75, B 55–74, C < 55. "X" = disqualified (outside Sydney,
// closing, site unreadable or placeholder): kept for the record, never
// queued. A score is a research ranking, never permission to contact:
// outreach still needs Sai's approval and a compliance basis (see
// consent.ts and the outreach-drafter skill).

export type QualifyInput = {
  category: string | null;
  sydneyCoverage: "stated" | "implied" | "none" | "outside" | null;
  /** The site names Sydney regions or suburbs, not just "Sydney". */
  areaDetail?: boolean;
  /** Most recent dated thing on the site: "YYYY-MM" or "YYYY". */
  latestActivity: string | null;
  copyrightYear: number | null;
  abn: string | null;
  website: string | null;
  instagram: string | null;
  facebook: string | null;
  contactRoutes: string[];
  pricingPublished: boolean | null;
  eventTypes: string[];
  mobileOrHomeBased: boolean | null;
  flags: string[];
  noUnsolicitedMarketing?: boolean;
  closing?: boolean;
  unreadable?: string | null;
  placeholder?: boolean;
};

export type Qualification = {
  score: number;
  grade: "A" | "B" | "C" | "X";
  parts: { coverage: number; activity: number; demand: number; legitimacy: number; suitability: number };
  reasons: string[];
  abnStatus: "on_site_checksum_ok" | "on_site_checksum_failed" | "not_found";
  disqualified: string | null;
  /** False when the site asks not to be contacted for marketing. */
  outreachAllowed: boolean;
};

export type QualifyContext = { now: Date; liveByCategory: Record<string, number> };

/** 20 points for an empty category, tapering to 0 at 5+ live listings. */
export function categoryDemandPoints(live: number): number {
  if (live <= 0) return 20;
  if (live === 1) return 14;
  if (live === 2) return 10;
  if (live <= 4) return 5;
  return 0;
}

function monthsAgo(stamp: string, now: Date): number | null {
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(stamp);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : null;
  if (mo === null) return null;
  return (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - mo);
}

function activityPoints(latest: string | null, copyright: number | null, now: Date): [number, string] {
  const year = now.getUTCFullYear();
  if (latest) {
    const ago = monthsAgo(latest, now);
    if (ago !== null && ago <= 3) return [25, `dated activity ${latest} (within 90 days)`];
    if (ago !== null && ago <= 12) return [18, `dated activity ${latest} (within 12 months)`];
    if (ago === null && Number(latest.slice(0, 4)) === year) return [10, `activity in ${year}, no month shown`];
    if (ago === null && Number(latest.slice(0, 4)) === year - 1) return [6, `activity in ${year - 1}, no month shown`];
  }
  if (copyright === year) return [8, `footer copyright ${year} only (weak signal)`];
  if (copyright === year - 1) return [4, `footer copyright ${year - 1} only`];
  return [0, latest || copyright ? `nothing newer than ${latest ?? copyright}` : "no dated activity on the site"];
}

const PARTY_EVENTS = ["birthday", "kids"];
const OTHER_PRIVATE = ["engagement", "baby_shower", "naming", "vow_renewal", "cultural", "corporate"];

export function qualify(input: QualifyInput, ctx: QualifyContext): Qualification {
  const reasons: string[] = [];

  // Coverage (25)
  const coverage =
    input.sydneyCoverage === "stated" ? (input.areaDetail ? 25 : 20) : input.sydneyCoverage === "implied" ? 12 : 0;
  reasons.push(`Coverage ${coverage}/25: ${input.sydneyCoverage ?? "unknown"}${input.areaDetail ? ", names Sydney regions" : ""}`);

  // Activity (25)
  const [activity, actWhy] = activityPoints(input.latestActivity, input.copyrightYear, ctx.now);
  reasons.push(`Activity ${activity}/25: ${actWhy}`);

  // Demand (20)
  const live = input.category ? (ctx.liveByCategory[input.category] ?? 0) : 99;
  const demand = input.category ? categoryDemandPoints(live) : 0;
  reasons.push(`Demand ${demand}/20: ${input.category ?? "no category"} has ${input.category ? live : "?"} live listing(s)`);

  // Legitimacy (15)
  const abnOk = normalizeAbn(input.abn);
  const abnStatus: Qualification["abnStatus"] = input.abn ? (abnOk ? "on_site_checksum_ok" : "on_site_checksum_failed") : "not_found";
  let legitimacy = 0;
  if (abnOk) legitimacy += 5;
  if (input.website) legitimacy += 3;
  if (input.instagram || input.facebook) legitimacy += 2;
  if (input.contactRoutes.some((r) => r !== "instagram")) legitimacy += 2;
  if (input.pricingPublished) legitimacy += 3;
  legitimacy = Math.max(0, Math.min(15, legitimacy - Math.min(4, input.flags.filter((f) => /stale|placeholder|error|unverified/i.test(f)).length * 2)));
  reasons.push(`Legitimacy ${legitimacy}/15: ABN ${abnStatus.replace(/_/g, " ")}${input.pricingPublished ? ", prices published" : ""}`);

  // Suitability (15)
  const ev = new Set(input.eventTypes);
  let suitability = 0;
  if (PARTY_EVENTS.some((e) => ev.has(e))) suitability += 6;
  suitability += Math.min(4, OTHER_PRIVATE.filter((e) => ev.has(e)).length * 2);
  if (input.mobileOrHomeBased) suitability += 3;
  else if (input.mobileOrHomeBased === null) suitability += 1;
  if (input.contactRoutes.length) suitability += 2;
  suitability = Math.min(15, suitability);
  reasons.push(`Suitability ${suitability}/15: events ${input.eventTypes.join(", ") || "none listed"}${input.mobileOrHomeBased ? "; mobile/home-based" : ""}`);

  const parts = { coverage, activity, demand, legitimacy, suitability };
  const score = coverage + activity + demand + legitimacy + suitability;

  const disqualified = input.unreadable
    ? `Site could not be read (${input.unreadable})`
    : input.closing
      ? "Business says it is closing"
      : input.sydneyCoverage === "outside"
        ? "Serves outside Sydney only"
        : input.placeholder
          ? "Site shows placeholder or template content"
          : null;

  const grade: Qualification["grade"] = disqualified ? "X" : score >= 75 ? "A" : score >= 55 ? "B" : "C";
  return { score, grade, parts, reasons, abnStatus, disqualified, outreachAllowed: !input.noUnsolicitedMarketing && !disqualified };
}
