// What a vendor listing still needs before customers can judge it at a
// glance. Only facts about the listing itself — nothing estimated.

export type CompletenessInput = {
  id: string;
  bio: string | null;
  abn: string | null;
  locations_serviced: string[] | null;
  event_types: string[] | null;
  photoCount: number;
  packageCount: number;
  /** Quote-priced with complete quote details: stands in for a package. */
  quoteProfile?: boolean;
  /** Shown packages with nothing under "What's included". Left out where unknown (admin views). */
  packagesWithoutInclusions?: number;
};

export type ChecklistItem = { key: string; label: string; done: boolean; href: string };

/** Customers skim short bios; a couple of sentences is the floor. */
export const MIN_BIO_LENGTH = 60;
/** One quality photo is enough to submit for review (Sai, 1 Dec 2026; 20261208090000). */
export const MIN_PHOTOS = 1;
/** What we suggest for a fuller portfolio: never a blocker. */
export const RECOMMENDED_PHOTOS = 3;

export function profileChecklist(l: CompletenessInput): ChecklistItem[] {
  const edit = `/vendor-dashboard/edit/${l.id}`;
  return [
    { key: "photos", label: "Add a photo of your work", done: l.photoCount >= MIN_PHOTOS, href: "/vendor-dashboard/finish#photos" },
    { key: "photos_more", label: `Add ${RECOMMENDED_PHOTOS} or more photos (recommended)`, done: l.photoCount >= RECOMMENDED_PHOTOS, href: "/vendor-dashboard/finish#photos" },
    l.quoteProfile
      ? { key: "packages", label: "Your quote details", done: true, href: "/vendor-dashboard/finish#quote" }
      : { key: "packages", label: "Add a package so customers see what's included", done: l.packageCount > 0, href: "/vendor-dashboard/finish#packages" },
    ...(l.packageCount > 0 && l.packagesWithoutInclusions !== undefined
      ? [{ key: "inclusions", label: "Say what's included in each package", done: l.packagesWithoutInclusions === 0, href: "/vendor-dashboard/pricing" }]
      : []),
    { key: "bio", label: "Write a short description of your business", done: (l.bio?.trim().length ?? 0) >= MIN_BIO_LENGTH, href: edit },
    { key: "areas", label: "List the areas you service", done: !!l.locations_serviced?.length, href: edit },
    { key: "events", label: "Choose the events you cover", done: !!l.event_types?.length, href: edit },
    { key: "abn", label: "Add your ABN (optional)", done: !!l.abn, href: edit },
  ];
}

export function completenessPercent(items: ChecklistItem[]) {
  return items.length ? Math.round((items.filter((i) => i.done).length / items.length) * 100) : 100;
}
