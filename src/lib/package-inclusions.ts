// What a package includes ("5 hours coverage", "200 edited photos", "Online
// gallery"): vendor_packages.inclusions, text[] of at most 20 items
// (20261024090000). Vendors type one per line; customers compare packages
// by it (vendor feedback, 8 Dec 2026).

/** The database's limit (cardinality(inclusions) <= 20). */
export const MAX_INCLUSIONS = 20;
/** The package editor's per-item limit (package-schema.ts). */
export const INCLUSION_MAX_LENGTH = 120;

/** Trimmed, no blanks or repeats (ignoring case), within the limits above. */
export function cleanInclusions(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const item = raw.trim().slice(0, INCLUSION_MAX_LENGTH).trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length === MAX_INCLUSIONS) break;
  }
  return out;
}

/** A textarea's text, one inclusion per line. */
export function inclusionsFromText(text: string): string[] {
  return cleanInclusions(text.split(/\r?\n/));
}

/**
 * What the quote form adds to the customer's own free-text details when they
 * ask about a package: a sentence the vendor reads, never a new field.
 */
export function packageInterestLine(name: string) {
  return `I'm interested in your ${name.trim()} package.`;
}
