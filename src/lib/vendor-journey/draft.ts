import { z } from "zod";
import { EVENT_TYPES, LAUNCH_CATEGORIES, type VendorCategory } from "@/lib/config";
import { pricingComplete, type PricingDraft } from "@/lib/pricing-model";
import { descriptionMinFor } from "@/lib/listing-completion";
import { isValidAbn } from "@/lib/abn";

// The private listing a vendor (or our team, with the owner's permission)
// builds before an Evntly account exists. Shared by the browser builder, the
// server actions that save it and the admin "prepare a draft" form.
//
// Nothing here is public. A draft becomes a service_providers row only when
// the owner is signed in with a verified email, gives their ABN and accepts
// the Vendor Service Agreement (saveDraftAsListing); it goes live only after
// they submit it for review and an admin approves it. Same gates as before.

export type DraftPackage = {
  name: string;
  description: string;
  /** Dollars. Always set by the vendor; suggestions never contain a price. */
  price: number | null;
  includedHours: number | null;
  inclusions: string[];
  /** The vendor ticked "Add to my listing" on this package. */
  approved: boolean;
};

export type ListingDraft = PricingDraft & {
  serviceType: string;
  businessName: string;
  city: string;
  latitude?: number | null;
  longitude?: number | null;
  eventTypes: string[];
  bio: string;
  /** Where the description came from, for funnel tracking only. */
  bioSource?: "vendor" | "assisted" | "suggested";
  instagram: string;
  website: string;
  packages: DraftPackage[];
  /**
   * Quote-priced businesses (pricingModel "quote"): what they offer and what
   * they need to know to quote, prepared by our team from the owner's own
   * words or public pages. Copied to the listing's quote profile when it's
   * saved (LISTING_QUOTE_PROFILE), so they can submit without a priced
   * package. Never contains a price.
   */
  quoteServices?: string[];
  quoteNeeds?: string;
  /**
   * Fully assisted onboarding (Phase 4a, approved 2 Dec 2026). Prepared by our
   * team or the research step from the owner's words and public records;
   * every one is shown to the owner, who confirms or changes it.
   *  - serviceAreas: places their own pages or messages name (copied to the
   *    listing's service areas when it's saved).
   *  - abnCandidate: an ABN printed on their own site or found on ABN Lookup,
   *    with where it came from. Never saved as their ABN until THEY save it.
   *  - preparedPackages: package names and inclusions they describe, with NO
   *    price. Offered as starting points; the owner sets every price.
   */
  serviceAreas?: string[];
  abnCandidate?: AbnCandidate;
  preparedPackages?: PreparedPackage[];
};

export type AbnCandidate = { abn: string; entityName: string; foundAt: string };
export type PreparedPackage = { name: string; description: string; includedHours: number | null; inclusions: string[] };

export const EMPTY_DRAFT: ListingDraft = {
  serviceType: "",
  businessName: "",
  city: "",
  eventTypes: [],
  pricingModel: "from",
  hourlyRate: null,
  basePrice: null,
  bio: "",
  instagram: "",
  website: "",
  packages: [],
};

export const MAX_PACKAGES = 4;
export const BIO_MAX = 1200;

// Too long is trimmed, not thrown away: a pasted bio must never vanish.
const text = (max: number) =>
  z
    .string()
    .catch("")
    .transform((v) => v.trim().slice(0, max));
const money = z.number().min(0).max(1_000_000).nullable().catch(null);

const packageSchema = z.object({
  name: z.string().transform((v) => v.trim().slice(0, 80)).pipe(z.string().min(1)),
  description: text(600),
  price: money,
  includedHours: z.number().min(0.5).max(72).nullable().catch(null),
  inclusions: z
    .array(z.string())
    .catch([])
    .transform((v) => v.map((i) => i.trim().slice(0, 120)).filter(Boolean).slice(0, 10)),
  approved: z.boolean().catch(false),
});

/**
 * Untrusted input (browser, stored JSON) → a clean draft. Unknown fields are
 * dropped and bad values fall back to empty, so an old or tampered draft
 * still opens instead of failing the whole save.
 */
export const listingDraftSchema = z.object({
  serviceType: z.string().catch("").transform((v) => (LAUNCH_CATEGORIES.includes(v as VendorCategory) ? v : "")),
  businessName: text(120),
  city: text(120),
  latitude: z.number().min(-90).max(90).nullable().optional().catch(null),
  longitude: z.number().min(-180).max(180).nullable().optional().catch(null),
  eventTypes: z
    .array(z.string())
    .catch([])
    .transform((v) => [...new Set(v.filter((t) => (EVENT_TYPES as readonly string[]).includes(t)))]),
  pricingModel: z.enum(["hourly", "fixed", "from", "quote"]).catch("from"),
  hourlyRate: money.optional(),
  basePrice: money.optional(),
  bio: text(BIO_MAX),
  bioSource: z.enum(["vendor", "assisted", "suggested"]).optional().catch(undefined),
  instagram: text(120),
  website: text(200),
  packages: z
    .array(z.unknown())
    .catch([])
    .transform((list) =>
      list
        .map((p) => packageSchema.safeParse(p))
        .filter((r) => r.success)
        .map((r) => r.data as DraftPackage)
        .slice(0, MAX_PACKAGES)
    ),
  quoteServices: z
    .array(z.string())
    .optional()
    .catch(undefined)
    .transform((v) =>
      v === undefined
        ? undefined
        : [...new Set(v.map((s) => s.trim().slice(0, 60)).filter((s) => s.length >= 2))].slice(0, MAX_QUOTE_SERVICES)
    ),
  quoteNeeds: z
    .string()
    .optional()
    .catch(undefined)
    .transform((v) => (v === undefined ? undefined : v.trim().slice(0, 300))),
  serviceAreas: z
    .array(z.string())
    .optional()
    .catch(undefined)
    .transform((v) =>
      v === undefined ? undefined : [...new Set(v.map((a) => a.trim().slice(0, 60)).filter((a) => a.length >= 2))].slice(0, MAX_SERVICE_AREAS)
    ),
  // Only a checksum-valid ABN survives; anything else is dropped, never "fixed".
  abnCandidate: z
    .object({ abn: z.string(), entityName: z.string().catch(""), foundAt: z.string().catch("") })
    .optional()
    .catch(undefined)
    .transform((v) => {
      if (!v) return undefined;
      const abn = v.abn.replace(/\D/g, "");
      if (!isValidAbn(abn)) return undefined;
      return { abn, entityName: v.entityName.trim().slice(0, 200), foundAt: v.foundAt.trim().slice(0, 300) };
    }),
  // No price field at all: a prepared package can't carry one.
  preparedPackages: z
    .array(z.unknown())
    .optional()
    .catch(undefined)
    .transform((list) =>
      list === undefined
        ? undefined
        : list
            .map((p) => preparedPackageSchema.safeParse(p))
            .filter((r) => r.success)
            .map((r) => r.data as PreparedPackage)
            .slice(0, MAX_PACKAGES)
    ),
});

const preparedPackageSchema = z.object({
  name: z
    .string()
    .transform((v) => v.trim().slice(0, 80))
    .pipe(z.string().min(2))
    .refine((v) => !PRICE_LIKE.test(v), "No prices in prepared packages"),
  description: z
    .string()
    .catch("")
    .transform((v) => (PRICE_LIKE.test(v) ? "" : v.trim().slice(0, 600))),
  includedHours: z.number().min(0.5).max(72).nullable().catch(null),
  inclusions: z
    .array(z.string())
    .catch([])
    .transform((v) => v.map((i) => i.trim().slice(0, 120)).filter((i) => i && !PRICE_LIKE.test(i)).slice(0, 10)),
});

export const MAX_SERVICE_AREAS = 12;
/**
 * Admin text, one package per line: "Name: inclusion, inclusion". Anything
 * that looks like a price ($, "from 300", "per hour") is refused: the owner
 * always sets prices.
 */
export function parsePreparedPackages(text: string): PreparedPackage[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !PRICE_LIKE.test(line))
    .map((line) => {
      const i = line.indexOf(":");
      const name = i >= 0 ? line.slice(0, i) : line;
      const rest = i >= 0 ? line.slice(i + 1) : "";
      return { name: name.trim().slice(0, 80), description: "", includedHours: null, inclusions: rest.split(",").map((i) => i.trim()).filter(Boolean).slice(0, 10) };
    })
    .filter((p) => p.name.length >= 2)
    .slice(0, MAX_PACKAGES);
}
const PRICE_LIKE = /\$\s*\d|\b\d+(\.\d+)?\s*(aud|dollars?)\b|\bfrom\s+\$?\d{2,}|\bper\s+(hour|hr|person|head)\b/i;
/** Where the listing says it works: the prepared areas, else the base suburb. */
export function serviceAreasFor(d: ListingDraft): string[] {
  const areas = d.serviceAreas ?? [];
  if (areas.length) return areas;
  return d.city ? [d.city] : [];
}

/** Same limits as save_quote_profile (20261206090000): 12 services, 2–60 characters each. */
export const MAX_QUOTE_SERVICES = 12;
/** Quote details we prepared, ready to copy to the listing's quote profile. */
export function preparedQuoteProfile(d: ListingDraft): { services: string[]; needs: string } | null {
  if (d.pricingModel !== "quote") return null;
  const services = d.quoteServices ?? [];
  const needs = (d.quoteNeeds ?? "").trim();
  return services.length || needs ? { services, needs } : null;
}

export function parseDraft(value: unknown): ListingDraft {
  const parsed = listingDraftSchema.safeParse(value ?? {});
  return parsed.success ? { ...EMPTY_DRAFT, ...(parsed.data as ListingDraft) } : { ...EMPTY_DRAFT };
}

// ── Steps ────────────────────────────────────────────────────────────────
// One question per screen. "required" steps must be answered to continue;
// the rest can be skipped and finished later.

export const BUILDER_STEPS = [
  { id: "category", title: "What kind of event business do you run?", required: true },
  { id: "name", title: "What's your business called?", required: true },
  { id: "location", title: "Where are you based?", required: true },
  { id: "events", title: "Which events do you work?", required: true },
  { id: "pricing", title: "How do you usually price?", required: true },
  { id: "about", title: "Tell customers about your business", required: false },
  { id: "packages", title: "Add a package customers can book", required: false },
  { id: "review", title: "Your listing preview", required: false },
] as const;
export type BuilderStepId = (typeof BUILDER_STEPS)[number]["id"];

export function stepComplete(step: BuilderStepId, d: ListingDraft): boolean {
  switch (step) {
    case "category":
      return !!d.serviceType;
    case "name":
      return d.businessName.trim().length >= 2;
    case "location":
      return d.city.trim().length >= 2;
    case "events":
      return d.eventTypes.length > 0;
    case "pricing":
      return pricingComplete(d);
    case "about":
      return d.bio.trim().length >= descriptionMinFor(d.serviceType);
    case "packages":
      return approvedPackages(d).length > 0;
    case "review":
      return true;
  }
}

/** Packages the vendor approved and priced: the only ones that get saved. */
export function approvedPackages(d: ListingDraft): DraftPackage[] {
  return d.packages.filter((p) => p.approved && p.price != null && p.price >= 1);
}

/** The first step still needing an answer (where a returning vendor lands). */
export function firstOpenStep(d: ListingDraft): number {
  const i = BUILDER_STEPS.findIndex((s) => s.required && !stepComplete(s.id, d));
  return i === -1 ? BUILDER_STEPS.length - 1 : i;
}

/** Enough to create a listing (everything the old 5-step form required, bar ABN and agreement). */
export function readyToSave(d: ListingDraft): boolean {
  return BUILDER_STEPS.filter((s) => s.required).every((s) => stepComplete(s.id, d));
}

/** 0–100, for the progress bar. Optional steps count once answered. */
export function draftProgress(d: ListingDraft): number {
  const done = BUILDER_STEPS.filter((s) => s.id !== "review" && stepComplete(s.id, d)).length;
  return Math.round((done / (BUILDER_STEPS.length - 1)) * 100);
}

/** Only the first time a draft has something worth keeping on the server. */
export function worthSaving(d: ListingDraft): boolean {
  return !!d.serviceType && d.businessName.trim().length >= 2;
}

// ── Links the vendor gives us ────────────────────────────────────────────

/** "@name", "instagram.com/name/" → "name". Null when it isn't a handle. */
export function instagramHandle(value: string): string | null {
  const v = value.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(v) ? v : null;
}

/** A plain http(s) website, or null. */
export function websiteUrl(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
