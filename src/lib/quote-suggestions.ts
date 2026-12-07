import type { VendorCategory } from "@/lib/config";
import { packageTemplatesFor } from "@/lib/package-templates";

// Suggested quote details, so a quote-priced vendor CONFIRMS or edits instead
// of typing everything (approved by Sai, 1 Dec 2026). Suggestions only:
// nothing is saved until the vendor presses Save, and nothing claims a
// credential, review, price or service the vendor didn't confirm. Built from
// the category, the event types they chose and words in their own (verified)
// listing description; never from anything a customer can't see them confirm.

const SERVICES: Record<VendorCategory, string[]> = {
  photographer: ["Wedding photography", "Event photography", "Engagement shoots", "Edited online gallery", "Second shooter"],
  videographer: ["Wedding films", "Highlight reel", "Event videography", "Drone footage", "Full ceremony edit"],
  dj: ["DJ for the reception", "PA and sound system", "Dance floor lighting", "Ceremony music", "Microphone for speeches"],
  mc: ["MC for the reception", "Run sheet planning", "Bilingual MC", "Games and entertainment", "Liaising with the venue"],
  celebrant: ["Wedding ceremonies", "Elopements", "Vow renewals", "Legal paperwork (NOIM)", "Rehearsal"],
  florist: ["Bridal bouquets", "Ceremony arbour flowers", "Table centrepieces", "Buttonholes and corsages", "Event installations"],
  decorator: ["Ceremony styling", "Reception table styling", "Backdrops and arches", "Balloon styling", "Setup and pack-down"],
  makeup_artist: ["Bridal makeup", "Bridal party makeup", "Hair styling", "Trial session", "On-location service"],
  cakes_desserts: ["Wedding cakes", "Celebration cakes", "Dessert tables", "Cupcakes", "Dietary options (gluten-free, vegan)"],
  caterer: ["Canapés", "Buffet catering", "Plated dinners", "Grazing tables", "Staff and service"],
  event_planner: ["Full event planning", "On-the-day coordination", "Vendor bookings", "Budget planning", "Run sheets"],
  av_lighting: ["PA and sound system", "Microphones for speeches", "Stage and dance floor lighting", "Uplighting", "Projector or screens", "Technician on the day"],
  venue: ["Ceremony space", "Reception space", "In-house catering", "Bar packages", "Accommodation nearby"],
};

const NEEDS: Record<VendorCategory, string> = {
  photographer: "Your date, venue, how many hours of coverage and the style you like",
  videographer: "Your date, venue, hours of coverage and the kind of film you want",
  dj: "Your date, venue, guest numbers, hours and the music you love",
  mc: "Your date, venue, guest numbers and the formalities you have planned",
  celebrant: "Your date, location, guest numbers and the kind of ceremony you want",
  florist: "Your date, venue, colours and which flowers you need",
  decorator: "Your date, venue, guest numbers, theme and colours",
  makeup_artist: "Your date, location, how many people and your start time",
  cakes_desserts: "Your date, guest numbers, flavours and any dietary needs",
  caterer: "Your date, venue, guest numbers, style of service and dietary needs",
  event_planner: "Your date, type of event, guest numbers and budget",
  venue: "Your date, type of event and guest numbers",
  av_lighting: "Your date, venue, guest numbers, and what you need: sound, lighting, screens or all three",
};

/** One-tap reply times (hours). */
export const REPLY_OPTIONS = [
  { hours: 4, label: "Within a few hours" },
  { hours: 24, label: "Within 24 hours" },
  { hours: 48, label: "Within 2 days" },
  { hours: 72, label: "Within 3 days" },
] as const;

export type QuoteSuggestion = { services: string[]; needs: string; replyHours: number };

/**
 * Up to 6 suggested services (category list first, then the vendor's own
 * package templates), ranked up when their own description mentions them,
 * plus a suggested question for customers and a 24 h reply time.
 */
export function quoteSuggestions(category: string | null | undefined, opts: { eventTypes?: string[]; bio?: string | null } = {}): QuoteSuggestion {
  const cat = (category ?? "") as VendorCategory;
  const base = SERVICES[cat] ?? [];
  const fromTemplates = packageTemplatesFor(cat).map((t) => t.name);
  const bio = (opts.bio ?? "").toLowerCase();
  const seen = new Set<string>();
  const all = [...base, ...fromTemplates].filter((s) => {
    const k = s.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // Words from their own description count as a signal, never as a new service.
  const mentioned = (s: string) => s.toLowerCase().split(/\W+/).some((w) => w.length > 4 && bio.includes(w));
  const ranked = [...all.filter(mentioned), ...all.filter((s) => !mentioned(s))].slice(0, 6);
  let needs = NEEDS[cat] ?? "Your date, venue and guest numbers";
  const events = (opts.eventTypes ?? []).filter(Boolean);
  if (events.length === 1) needs = `${needs} (for your ${events[0].toLowerCase()})`;
  return { services: ranked.slice(0, 3), needs, replyHours: 24 };
}

/** The extra suggestions shown as tap-to-add chips (not pre-filled). */
export function moreServiceIdeas(category: string | null | undefined, chosen: string[]): string[] {
  const cat = (category ?? "") as VendorCategory;
  const have = new Set(chosen.map((s) => s.toLowerCase()));
  return [...(SERVICES[cat] ?? []), ...packageTemplatesFor(cat).flatMap((t) => [t.name, ...t.inclusions])]
    .filter((s, i, a) => a.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i)
    .filter((s) => !have.has(s.toLowerCase()) && s.length <= 60)
    .slice(0, 10);
}
