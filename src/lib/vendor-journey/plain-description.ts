import { categoryLabel, LAUNCH_CITY } from "@/lib/config";
import { BIO_MAX, type ListingDraft } from "@/lib/vendor-journey/draft";

// The plain description writer, shared by the server (assist.ts) and the
// listing builder, which shows it straight away as a prepared description
// for the vendor to confirm or edit (Sai, 1 Dec 2026: descriptions are
// required, so prepare one). Only the vendor's own answers go in; nothing
// is invented.

export type PlainDescriptionInput = Pick<ListingDraft, "serviceType" | "businessName" | "city" | "eventTypes"> & {
  /** The vendor's own words: what they do, their style, what's included. */
  notes: string;
};

function listOf(items: string[]) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function sentence(s: string) {
  const t = s.trim().replace(/\s+/g, " ");
  if (!t) return "";
  const capped = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
}

/** A description made only from the vendor's own answers. */
export function plainDescription(input: PlainDescriptionInput): string {
  const category = categoryLabel(input.serviceType).toLowerCase();
  const name = input.businessName.trim() || "We";
  const where = input.city.trim() ? `based in ${input.city.trim()}` : `in ${LAUNCH_CITY}`;
  const events = input.eventTypes.map((e) => e.toLowerCase());
  const opener = `${name} is a ${category} ${where}${events.length ? `, working ${listOf(events)} events` : ""}.`;
  const notes = input.notes
    .split(/\n+|(?<=[.!?])\s+/)
    .map(sentence)
    .filter(Boolean)
    .join(" ");
  const closer = "Send a quote request with your date and what you have in mind, and we'll reply with a quote.";
  return [opener, notes, closer].filter(Boolean).join("\n\n").slice(0, BIO_MAX);
}

