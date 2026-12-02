// What a listing needs before it can be submitted for review (and before an
// admin can approve it): at least 3 photos or videos of the vendor's work and
// at least 1 active package, or, for quote-priced vendors, a complete quote
// profile instead of the package (20261206090000_quote_profile, approved by
// Sai 1 Dec 2026; the form is behind LISTING_QUOTE_PROFILE). The database enforces the same rule
// (listing_completion(), submit_listing_for_review() and the approval gate
// in supabase/migrations/20261119090000_listing_completion_gate.sql), so
// keep the numbers in sync.

import { MIN_PHOTOS } from "@/lib/profile-completeness";

export { MIN_PHOTOS };
export const MIN_PACKAGES = 1;

// Per-category minimum (20261207090000, approved by Sai 1 Dec 2026). Same rule
// as public.min_photos_for() / description_min_for(): service-led vendors
// need 1 photo plus a 150+ character description; everyone else 3 photos plus
// an 80+ character description (the builder prepares one for them to confirm).
export const SERVICE_LED_CATEGORIES = ["dj", "mc", "celebrant", "event_planner"] as const;
export const DESCRIPTION_MIN = 150;
export const DESCRIPTION_MIN_VISUAL = 80;
export function isServiceLed(category: string | null | undefined): boolean {
  return (SERVICE_LED_CATEGORIES as readonly string[]).includes(category ?? "");
}
/** Photos needed to submit: one quality photo for every category (20261208090000). */
export function minPhotosFor(category?: string | null): number {
  void category;
  return MIN_PHOTOS;
}
/**
 * What we suggest, by category (never a blocker; reviewers judge quality):
 * portfolio-led work needs more, service-led work fewer.
 */
export function recommendedPhotosFor(category: string | null | undefined): number {
  if (category === "photographer" || category === "videographer") return 6;
  if (isServiceLed(category)) return 2;
  return 3;
}
export function descriptionMinFor(category: string | null | undefined): number {
  return isServiceLed(category) ? DESCRIPTION_MIN : DESCRIPTION_MIN_VISUAL;
}
export function descriptionOk(category: string | null | undefined, description: string | null | undefined): boolean {
  return (description ?? "").trim().length >= descriptionMinFor(category);
}
/** What the description step asks for, in the vendor's words. */
export function descriptionAsk(category: string | null | undefined): string {
  return isServiceLed(category)
    ? `a description of how you run the day (${DESCRIPTION_MIN}+ characters)`
    : `a short description of your work (${DESCRIPTION_MIN_VISUAL}+ characters)`;
}

export type ListingStatus = "draft" | "pending_review" | "approved" | "rejected" | "suspended";

export type CompletionStep = {
  key: "details" | "photos" | "description" | "packages" | "submit";
  label: string;
  detail: string;
  done: boolean;
};

export type QuoteProfile = { services: string[] | null; needs: string | null; replyHours: number | null };

/** Same rule as public.quote_profile_complete(). */
export function quoteProfileComplete(q: QuoteProfile | null | undefined): boolean {
  if (!q) return false;
  return (q.services?.length ?? 0) >= 3 && (q.needs?.trim().length ?? 0) >= 10 && q.replyHours != null && q.replyHours >= 1 && q.replyHours <= 168;
}

/** Quote-priced with a complete quote profile (stands in for the package). */
export function hasQuoteProfile(r: { pricing_model?: string | null; quote_services?: string[] | null; quote_needs?: string | null; quote_reply_hours?: number | null }) {
  return r.pricing_model === "quote" && quoteProfileComplete({ services: r.quote_services ?? null, needs: r.quote_needs ?? null, replyHours: r.quote_reply_hours ?? null });
}

export function quoteProfileEnabled(): boolean {
  return process.env.LISTING_QUOTE_PROFILE === "on";
}

/**
 * `quoteProfile`: true when the listing is quote-priced AND its quote profile
 * is complete (stands in for the package). Same rule as listing_completion().
 */
export function isListingComplete(c: {
  photos: number;
  packages: number;
  quoteProfile?: boolean;
  /** service_type; without it the 3-photo default applies (and no description rule: legacy callers). */
  category?: string | null;
  description?: string | null;
}) {
  return (
    c.photos >= minPhotosFor(c.category) &&
    (c.category === undefined || descriptionOk(c.category, c.description)) &&
    (c.packages >= MIN_PACKAGES || c.quoteProfile === true)
  );
}

/** The checklist shown on /vendor-dashboard/finish, in order. */
export function completionSteps(c: {
  photos: number;
  packages: number;
  status: string | null;
  hasAbn?: boolean;
  /** Our team found an ABN for them (Phase 4a): they confirm it rather than add one. */
  abnPrepared?: boolean;
  /** Quote-priced with the quote profile form available: a package OR the profile. */
  quoteOption?: boolean;
  quoteProfile?: boolean;
  category?: string | null;
  description?: string | null;
}): CompletionStep[] {
  const submitted = c.status !== null && c.status !== "draft";
  // A listing saved from a claim before its ABN (20261203090000) still needs it.
  const hasAbn = c.hasAbn !== false;
  const minPhotos = minPhotosFor(c.category);
  const descLen = (c.description ?? "").trim().length;
  const descMin = descriptionMinFor(c.category);
  return [
    hasAbn
      ? { key: "details", label: "Business details", detail: "Name, category, pricing, areas and ABN", done: true }
      : c.abnPrepared
        ? { key: "details", label: "Confirm your ABN", detail: "We've filled it in from public records. Check it's yours, then save it", done: false }
        : { key: "details", label: "Add your ABN", detail: "Needed before you submit. Applying is free at abr.gov.au", done: false },
    {
      key: "photos",
      label: isServiceLed(c.category) ? "Add a photo of you at work or your setup" : "Add a photo of your work",
      detail: c.photos >= minPhotos ? `${c.photos} added${c.photos < recommendedPhotosFor(c.category) ? ` · ${recommendedPhotosFor(c.category)} recommended` : ""}` : `1 needed · ${recommendedPhotosFor(c.category)} recommended`,
      done: c.photos >= minPhotos,
    },
    ...(c.category !== undefined
      ? [
          {
            key: "description" as const,
            label: isServiceLed(c.category)
              ? `Describe how you run the day (${descMin}+ characters)`
              : `Describe your work (${descMin}+ characters)`,
            detail: descLen >= descMin ? "Done" : `${descLen} of ${descMin} characters`,
            done: descLen >= descMin,
          },
        ]
      : []),
    c.quoteOption
      ? {
          key: "packages",
          label: "Add your quote details (or a package)",
          detail: c.quoteProfile ? "Done" : c.packages > 0 ? `${c.packages} active package${c.packages === 1 ? "" : "s"}` : "What you offer and how you quote",
          done: c.quoteProfile === true || c.packages >= MIN_PACKAGES,
        }
      : {
          key: "packages",
          label: "Add at least one package",
          detail: c.packages > 0 ? `${c.packages} active` : "What's included and the price",
          done: c.packages >= MIN_PACKAGES,
        },
    {
      key: "submit",
      label: "Submit for review",
      detail: submitted ? "Done" : "Our team checks every listing before it goes live",
      done: submitted,
    },
  ];
}

/** Hours after a draft was created when each reminder is due. */
export const REMINDER_SCHEDULE = [
  { kind: "24h", afterHours: 24 },
  { kind: "72h", afterHours: 72 },
] as const;
export type ReminderKind = (typeof REMINDER_SCHEDULE)[number]["kind"];
/** Drafts older than this get no more reminders. */
export const REMINDER_MAX_AGE_HOURS = 14 * 24;

/**
 * Which reminder (if any) a draft is due, given its age and the reminders
 * already sent. Only the latest one that's due is sent, so a draft first
 * seen at 80 hours gets the 72 h email and never a late "24 h" one.
 */
export function dueReminder(ageHours: number, sent: readonly string[]): ReminderKind | null {
  if (ageHours < REMINDER_SCHEDULE[0].afterHours || ageHours > REMINDER_MAX_AGE_HOURS) return null;
  const due = [...REMINDER_SCHEDULE].reverse().find((r) => ageHours >= r.afterHours);
  if (!due || sent.includes(due.kind)) return null;
  // The 72 h reminder replaces a missed 24 h one; after it, nothing more.
  if (due.kind === "24h" && sent.includes("72h")) return null;
  return due.kind;
}

/** Where a vendor finishes (and later reviews) their listing. */
export const FINISH_PATH = "/vendor-dashboard/finish";

export type DueListingReminder = {
  providerId: string;
  name: string;
  ownerUserId: string | null;
  kind: ReminderKind;
  photos: number;
  packages: number;
  category?: string | null;
  description?: string | null;
};

/**
 * The reminders the hourly job should send: drafts still missing photos or a
 * package, at the latest step of the schedule they've reached and haven't
 * been sent. Complete drafts are skipped (the vendor only has to submit).
 */
export function pickListingReminders(
  drafts: {
    id: string;
    name: string;
    owner_user_id: string | null;
    created_at: string;
    quoteProfile?: boolean;
    category?: string | null;
    description?: string | null;
  }[],
  rows: {
    photos: { provider_id: string }[];
    packages: { provider_id: string }[];
    sent: { provider_id: string; kind: string }[];
  },
  now: Date,
): DueListingReminder[] {
  const count = (list: { provider_id: string }[], id: string) => list.filter((r) => r.provider_id === id).length;
  const due: DueListingReminder[] = [];
  for (const d of drafts) {
    const photos = count(rows.photos, d.id);
    const packages = count(rows.packages, d.id);
    if (isListingComplete({ photos, packages, quoteProfile: d.quoteProfile, category: d.category, description: d.description })) continue;
    const ageHours = (now.getTime() - new Date(d.created_at).getTime()) / 3600_000;
    const sent = rows.sent.filter((s) => s.provider_id === d.id).map((s) => s.kind);
    const kind = dueReminder(ageHours, sent);
    if (kind)
      due.push({
        providerId: d.id,
        name: d.name,
        ownerUserId: d.owner_user_id,
        kind,
        photos,
        packages,
        ...(d.category !== undefined && { category: d.category, description: d.description ?? null }),
      });
  }
  return due;
}
