import type { ActivityVerdict } from "./types";

// Is the business still trading? From dates on its own pages: blog/post
// dates, "© 2026", "Updated November 2026", event dates. The latest date
// that isn't in the future wins.
//   active  = within the last 12 months
//   stale   = the latest date found is older than that
//   unknown = no dates found (a human checks, e.g. their Instagram)
// A copyright year alone is weak (some sites print the current year
// automatically), so it only counts as "active" with a note saying so.

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MON = MONTHS.map((m) => m.slice(0, 3));

/** "Nov", "November", "Sept" → 10 / 10 / 8; "Market" → -1. */
function monthIndex(word: string): number {
  const w = word.toLowerCase();
  const i = MON.indexOf(w.slice(0, 3));
  return i >= 0 && (MONTHS[i].startsWith(w) || w === "sept") ? i : -1;
}

export function latestDate(text: string, now: Date): { date: Date; kind: "date" | "copyright" } | null {
  const found: { date: Date; kind: "date" | "copyright" }[] = [];
  const push = (y: number, m: number, d: number, kind: "date" | "copyright") => {
    if (y < 2000 || m < 0 || m > 11 || d < 1 || d > 31) return;
    const date = new Date(Date.UTC(y, m, d));
    if (date.getTime() <= now.getTime() + 86_400_000) found.push({ date, kind });
  };
  // 12 November 2026 / 12 Nov 2026
  for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(20\d\d)\b/g)) {
    const mi = monthIndex(m[2]);
    if (mi >= 0) push(+m[3], mi, +m[1], "date");
  }
  // November 12, 2026 / November 2026
  for (const m of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?(20\d\d)\b/g)) {
    const mi = monthIndex(m[1]);
    if (mi >= 0) push(+m[3], mi, m[2] ? +m[2] : 1, "date");
  }
  // 2026-11-12
  for (const m of text.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) push(+m[1], +m[2] - 1, +m[3], "date");
  // © 2026 / Copyright 2018-2026
  for (const m of text.matchAll(/(?:©|&copy;|copyright)\s*(?:20\d\d\s*[-–]\s*)?(20\d\d)/gi)) push(+m[1], 0, 1, "copyright");
  if (!found.length) return null;
  const dated = found.filter((f) => f.kind === "date");
  const pool = dated.length ? dated : found;
  return pool.reduce((a, b) => (b.date > a.date ? b : a));
}

export function activity(texts: string[], now = new Date()): ActivityVerdict {
  const latest = latestDate(texts.filter(Boolean).join("\n"), now);
  if (!latest) return { verdict: "unknown", lastSeen: null, note: "No dates on the pages read; check their Instagram or reviews" };
  const iso = latest.date.toISOString().slice(0, 10);
  const ageDays = (now.getTime() - latest.date.getTime()) / 86_400_000;
  if (latest.kind === "copyright") {
    return latest.date.getUTCFullYear() >= now.getUTCFullYear() - 1
      ? { verdict: "active", lastSeen: iso, note: `Copyright ${latest.date.getUTCFullYear()} only (weak signal)` }
      : // An old footer year alone isn't proof they stopped trading.
        { verdict: "unknown", lastSeen: iso, note: `Only an old copyright year (${latest.date.getUTCFullYear()}); check their Instagram or reviews` };
  }
  return ageDays <= 365
    ? { verdict: "active", lastSeen: iso, note: `Latest date on site ${iso}` }
    : { verdict: "stale", lastSeen: iso, note: `Latest date on site ${iso} (over a year ago)` };
}
