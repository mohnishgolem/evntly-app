import { isValidAbn } from "@/lib/abn";
import { parsePreparedPackages, type PreparedPackage } from "@/lib/vendor-journey/draft";
import { parseCsv } from "@/lib/founding/csv";
import { isVendorCategory } from "@/lib/config";
import { categoryFromHint } from "./classify";
import { instagramHandle, normalizeName } from "./normalize";
import type { Candidate } from "./types";

// The recovery queue: one deduplicated list of people who already showed
// interest, seeded from Sai's recovery pack (outreach/12-recovery-pack-1-dec.csv,
// columns order, section, business, prospect_id, permission_class, evidence,
// flag, next_action, earliest_send, channel, path, category_id,
// listing_name, suburb, events, instagram_website, owner_words, note,
// sai_minutes, message_1..3, status).
//
// Priority: people who already agreed to assisted onboarding first (A1),
// then a yes to a listing (A2), interested (B), unclear (C), the rest.
// "Hold" rows stay held and "Done" rows are done: the import never turns a
// hold into a send.

export type QueueKind = "interested_prospect" | "account_no_listing" | "incomplete_listing";
export type PermissionClass = "A1" | "A2" | "B" | "C" | "-";

export type QueueRow = {
  dedupe_key: string;
  kind: QueueKind;
  permission_class: PermissionClass;
  priority: number;
  prospect_id: string | null;
  business_name: string;
  category: string | null;
  suburb: string | null;
  event_types: string[];
  links: string | null;
  section: string | null;
  permission_evidence: string | null;
  flag: string | null;
  next_action: string | null;
  earliest_send: string | null;
  channel: string | null;
  path: string | null;
  owner_email: string | null;
  owner_email_source: "owner_provided" | "published" | null;
  owner_words: string | null;
  messages: string[];
  sai_minutes: number | null;
  status: "open" | "held" | "done";
  /**
   * Phase 4c: research a person did from PUBLIC sources (their Instagram bio,
   * their own site, ABN Lookup), each with where it came from. Feeds the
   * research preview as evidence; an admin reviews it before any draft.
   * Never prices: parsed through the same rules as prepared packages.
   */
  research: PackResearch | null;
};

const CLASS_RANK: Record<PermissionClass, number> = { A1: 0, A2: 1, B: 2, C: 3, "-": 4 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = ["Wedding", "Birthday", "Corporate", "Engagement", "Cultural", "Party"];
const clip = (v: string | undefined, n: number) => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, n) : null;
};

/** "photographer (also video)" → photographer; "blank (ask)" → null. */
export function packCategory(v: string | undefined): string | null {
  const first = (v ?? "").trim().split(/[\s(]/)[0].toLowerCase();
  if (isVendorCategory(first)) return first;
  return categoryFromHint(v ?? null);
}

/** "@handle · site.com.au" → { instagram, website }. */
export function packLinks(v: string | undefined): { instagram: string | null; website: string | null } {
  let instagram: string | null = null;
  let website: string | null = null;
  for (const part of (v ?? "").split(/\s*·\s*|\s*,\s*/)) {
    const p = part.trim();
    if (!p) continue;
    if (/^@/.test(p) || /instagram\.com\//i.test(p)) instagram ??= instagramHandle(p);
    else if (/facebook\.com|fb\.com/i.test(p)) continue;
    else if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(p) || /^https?:\/\//i.test(p)) website ??= p;
    else if (/^[A-Za-z0-9._]{3,30}$/.test(p)) instagram ??= instagramHandle(p);
  }
  return { instagram, website };
}

/** "live email-matched draft: info@x.com.au" → that address and where it came from. */
export function packEmail(path: string | undefined): { email: string; source: "owner_provided" | "published" } | null {
  // "…draft: info@x.com.au" or "…draft on admin@x.com.au (ask…)": the first address after it.
  const m = (path ?? "").match(/email-matched draft\b[^@]{0,40}?([^\s,;():]+@[^\s,;()]+\.[a-z]{2,})/i);
  if (!m) return null;
  // An Evntly account's sign-up email, or one the owner sent us ("(owner gave
  // it)"), was given by the owner; anything else (their website, the address
  // we wrote to) was found published.
  const given = /^account exists/i.test((path ?? "").trim()) || /\(owner gave it\)/i.test(path ?? "");
  return { email: m[1].toLowerCase(), source: given ? "owner_provided" : "published" };
}

function kindOf(prospectId: string | null, path: string, business: string): QueueKind {
  if (/existing (draft )?listing/i.test(path)) return "incomplete_listing";
  if (!prospectId && /account/i.test(path + business)) return "account_no_listing";
  return "interested_prospect";
}

export function parseRecoveryPack(text: string): { rows: QueueRow[]; errors: string[]; duplicates: string[] } {
  const table = parseCsv(text);
  const errors: string[] = [];
  const duplicates: string[] = [];
  if (!table.length) return { rows: [], errors: ["The file is empty."], duplicates };
  const header = table[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  for (const required of ["business", "permission_class"]) {
    if (col(required) < 0) return { rows: [], errors: [`Missing column: ${required}`], duplicates };
  }
  if (table.length - 1 > 500) return { rows: [], errors: ["At most 500 rows."], duplicates };
  const seen = new Map<string, number>();
  const rows: QueueRow[] = [];
  table.slice(1).forEach((cells, i) => {
    const get = (name: string) => (col(name) >= 0 ? cells[col(name)] : undefined);
    const business = clip(get("business"), 200);
    if (!business) return void errors.push(`Row ${i + 2}: no business.`);
    const rawClass = (get("permission_class") ?? "").trim().toUpperCase();
    const permission_class = (["A1", "A2", "B", "C"].includes(rawClass) ? rawClass : "-") as PermissionClass;
    const prospectRaw = (get("prospect_id") ?? "").trim();
    const prospect_id = UUID.test(prospectRaw) ? prospectRaw.toLowerCase() : null;
    if (prospectRaw && !prospect_id) errors.push(`Row ${i + 2}: prospect_id "${prospectRaw}" isn't a UUID; matched by name instead.`);
    const path = (get("path") ?? "").trim();
    const kind = kindOf(prospect_id, path, business);
    // Same person once: by prospect id, else by the business name before any "(…)" note.
    const baseName = normalizeName(business.replace(/\s*\(.*$/, "").replace(/,\s*account$/i, "")) ?? business.toLowerCase();
    const dedupe_key = prospect_id ? `prospect:${prospect_id}` : `${kind === "incomplete_listing" ? "listing" : kind === "account_no_listing" ? "account" : "name"}:${baseName}`;
    if (seen.has(dedupe_key)) return void duplicates.push(`Row ${i + 2} (${business}) repeats row ${seen.get(dedupe_key)}.`);
    seen.set(dedupe_key, i + 2);
    const section = clip(get("section"), 120);
    const order = Number.parseInt(get("order") ?? "", 10);
    const email = packEmail(path);
    rows.push({
      dedupe_key,
      kind,
      permission_class,
      priority: CLASS_RANK[permission_class] * 1000 + (Number.isFinite(order) ? Math.min(order, 999) : 999),
      prospect_id,
      business_name: business,
      category: packCategory(get("category_id")),
      suburb: /^blank|not confirmed/i.test(get("suburb") ?? "") ? null : clip(get("suburb"), 120),
      event_types: EVENTS.filter((e) => new RegExp(`\\b${e}\\b`, "i").test(get("events") ?? "")),
      links: clip(get("instagram_website"), 300),
      section,
      permission_evidence: clip(get("evidence"), 1000),
      flag: clip(get("flag"), 1000),
      next_action: clip(get("next_action"), 500),
      earliest_send: clip(get("earliest_send"), 60),
      channel: clip(get("channel"), 200),
      path: clip(path, 300),
      owner_email: email?.email ?? null,
      owner_email_source: email?.source ?? null,
      owner_words: clip(get("owner_words"), 1000),
      messages: ["message_1", "message_2", "message_3"].map((m) => clip(get(m), 1000)).filter((m): m is string => !!m),
      sai_minutes: Number.isFinite(Number.parseInt(get("sai_minutes") ?? "", 10)) ? Number.parseInt(get("sai_minutes")!, 10) : null,
      research: parsePackResearch(get, (m) => errors.push(`Row ${i + 2}: ${m}`)),
      status: /^8\.|done/i.test(section ?? "") ? "done" : /^7\.|hold/i.test(section ?? "") ? "held" : "open",
    });
  });
  rows.sort((a, b) => a.priority - b.priority);
  return { rows, errors, duplicates };
}

/** Counts for the dry-run screen. */
export function queueSummary(rows: QueueRow[]) {
  const by = (f: (r: QueueRow) => string) => rows.reduce<Record<string, number>>((a, r) => ((a[f(r)] = (a[f(r)] ?? 0) + 1), a), {});
  return { total: rows.length, byClass: by((r) => r.permission_class), byKind: by((r) => r.kind), byStatus: by((r) => r.status) };
}

/** A queue row → an engine candidate (only interested prospects get a research preview). */
export function candidateFromQueue(r: QueueRow & { id?: string }, prospect?: Candidate["prospect"]): Candidate | null {
  if (r.kind !== "interested_prospect" || r.status !== "open") return null;
  const { instagram, website } = packLinks(r.links ?? undefined);
  return {
    source: "recovery_queue",
    queueId: r.id ?? null,
    prospectId: r.prospect_id,
    businessName: r.business_name.replace(/\s*\((?!.*\bltd\b)[^)]*\)\s*$/i, "").trim() || r.business_name,
    personName: r.business_name.match(/\(([^)]+)\)/)?.[1]?.replace(/^account:\s*/i, "") ?? null,
    categoryHint: r.category,
    suburb: r.suburb,
    website,
    instagram,
    eventTypesHint: r.event_types,
    research: r.research ?? null,
    ownerEmail: r.owner_email,
    ownerEmailSource: r.owner_email_source,
    // Only an explicit yes to us setting it up is proposed as permission;
    // an admin still confirms it before any claim link.
    proposedPermission: r.permission_class === "A1" && r.permission_evidence ? r.permission_evidence : null,
    packMessages: r.messages,
    prospect: prospect ?? null,
    sourceUrl: null,
  };
}

// ── Phase 4c: researched columns (all optional) ─────────────────────────────
//   about            a short description written in OUR words from public facts
//   service_areas    places they name, separated by ";"
//   abn, abn_name,   an ABN they publish or ABN Lookup shows for them, its
//   abn_source       registered name, and where it was seen (URL or "ABN Lookup")
//   packages         "Name: inclusion, inclusion" separated by " | " (no prices)
//   sources          the public pages used, separated by ";" (https only)
export type PackResearch = {
  about: string | null;
  serviceAreas: string[];
  abn: { abn: string; entityName: string; foundAt: string } | null;
  packages: PreparedPackage[];
  sources: string[];
};

export function parsePackResearch(get: (name: string) => string | undefined, warn: (m: string) => void): PackResearch | null {
  const about = clip(get("about"), 1200);
  const serviceAreas = (get("service_areas") ?? "").split(";").map((a) => a.trim()).filter((a) => a.length >= 2).slice(0, 12);
  const abnRaw = (get("abn") ?? "").replace(/\D/g, "");
  let abn: PackResearch["abn"] = null;
  if (abnRaw) {
    if (isValidAbn(abnRaw)) abn = { abn: abnRaw, entityName: clip(get("abn_name"), 200) ?? "", foundAt: clip(get("abn_source"), 300) ?? "" };
    else warn(`ABN "${get("abn")}" isn't a valid ABN; left out.`);
  }
  const packagesText = (get("packages") ?? "").split("|").map((p) => p.trim()).filter(Boolean).join("\n");
  const packages = parsePreparedPackages(packagesText);
  if (packagesText && packages.length < packagesText.split("\n").length) warn("a package with a price (or no name) was left out: prices only come from the owner.");
  const sources = (get("sources") ?? "")
    .split(";")
    .map((u) => u.trim())
    .filter((u) => /^https:\/\/[^\s]+$/i.test(u))
    .slice(0, 10);
  if (about && PRICE_IN_TEXT.test(about)) {
    warn("the description mentions a price; left out (prices only come from the owner).");
  }
  const cleanAbout = about && !PRICE_IN_TEXT.test(about) ? about : null;
  if (!cleanAbout && !serviceAreas.length && !abn && !packages.length) return null;
  if (!sources.length) warn("research without a source URL: add the public pages you used (sources column).");
  return { about: cleanAbout, serviceAreas, abn, packages, sources };
}
const PRICE_IN_TEXT = /\$\s*\d|\bfrom\s+\$?\d{2,}|\bper\s+(hour|hr|person|head)\b/i;
