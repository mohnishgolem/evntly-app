import { instagramHandle, nameSimilarity, normalizeAbn, normalizeName, normalizePerson, websiteDomain } from "./normalize";
import type { DuplicateKind, DuplicateMatch } from "./types";

// Is this candidate already known to Evntly? Matched against accounts,
// listings, drafts, prospects, earlier previews and the waitlist on business
// name, trading name, person name, Instagram handle, website domain, ABN and
// email. The database twin is discovery_find_duplicates() (same rules, used
// when previews are saved); this in-memory index serves dry runs and adds a
// fuzzy "possible" name match for a human to check.

export type KnownRecord = {
  kind: DuplicateKind;
  id: string;
  label: string;
  names?: (string | null | undefined)[];
  websites?: (string | null | undefined)[];
  instagrams?: (string | null | undefined)[];
  abns?: (string | null | undefined)[];
  emails?: (string | null | undefined)[];
  persons?: (string | null | undefined)[];
};

export type Identity = {
  businessName: string;
  tradingName?: string | null;
  personName?: string | null;
  website?: string | null;
  instagram?: string | null;
  abn?: string | null;
  email?: string | null;
};

type Indexed = KnownRecord & { n: Set<string>; d: Set<string>; i: Set<string>; a: Set<string>; e: Set<string>; ed: Set<string>; p: Set<string> };

const set = (vals: (string | null | undefined)[] | undefined, f: (v: string | null | undefined) => string | null) =>
  new Set((vals ?? []).map(f).filter((v): v is string => !!v));

// Shared hosting / link-in-bio domains aren't identities.
const SHARED_DOMAINS = new Set(["instagram.com", "facebook.com", "linktr.ee", "wixsite.com", "squarespace.com", "google.com", "business.site", "tiktok.com", "easyweddings.com.au"]);
// Free mail providers: an @gmail.com address says nothing about which business.
const FREE_MAIL = new Set(["gmail.com", "hotmail.com", "outlook.com", "yahoo.com", "yahoo.com.au", "icloud.com", "live.com", "live.com.au", "bigpond.com", "bigpond.net.au", "optusnet.com.au", "me.com", "protonmail.com"]);
const emailDomain = (v: string | null | undefined) => {
  const d = (v ?? "").trim().toLowerCase().split("@")[1] ?? "";
  return d && !FREE_MAIL.has(d) ? d : null;
};
const ownDomain = (v: string | null | undefined) => {
  const d = websiteDomain(v);
  return d && !SHARED_DOMAINS.has(d) ? d : null;
};

export class DuplicateIndex {
  private records: Indexed[];
  constructor(records: KnownRecord[]) {
    this.records = records.map((r) => ({
      ...r,
      n: set(r.names, normalizeName),
      d: set(r.websites, ownDomain),
      i: set(r.instagrams, instagramHandle),
      a: set(r.abns, normalizeAbn),
      e: set(r.emails, (v) => (v ?? "").trim().toLowerCase() || null),
      ed: set(r.emails, emailDomain),
      p: set(r.persons, normalizePerson),
    }));
  }

  add(r: KnownRecord) {
    this.records.push(new DuplicateIndex([r]).records[0]);
  }

  find(c: Identity, exclude?: { kind: DuplicateKind; id: string }): DuplicateMatch[] {
    const name = normalizeName(c.businessName);
    const trading = normalizeName(c.tradingName);
    const person = normalizePerson(c.personName);
    const dom = ownDomain(c.website);
    const ig = instagramHandle(c.instagram);
    const abn = normalizeAbn(c.abn);
    const email = (c.email ?? "").trim().toLowerCase() || null;
    const out: DuplicateMatch[] = [];
    for (const r of this.records) {
      if (exclude && r.kind === exclude.kind && r.id === exclude.id) continue;
      const m = (matchedOn: DuplicateMatch["matchedOn"], strength: DuplicateMatch["strength"]) =>
        out.push({ kind: r.kind, recordId: r.id, label: r.label, matchedOn, strength });
      if (dom && r.d.has(dom)) m("website_domain", "identity");
      // A business-domain email on an account or listing (bookings@studio.com
      // for studio.com): the same business, whatever name it signed up under.
      if (dom && !r.d.has(dom) && r.ed.has(dom)) m("email_domain", "identity");
      if (ig && r.i.has(ig)) m("instagram", "identity");
      if (abn && r.a.has(abn)) m("abn", "identity");
      if (email && r.e.has(email)) m("email", "identity");
      if (name && r.n.has(name)) m("business_name", "name");
      else if (trading && r.n.has(trading)) m("trading_name", "name");
      else if (name && [...r.n].some((x) => nameSimilarity(x, name) >= 0.75 && Math.min(x.length, name.length) >= 6)) m("similar_name", "possible");
      // A person's name is only compared with people (account holders,
      // listing contacts, prospects' contacts), never business names.
      if (person && r.p.has(person)) m("person_name", "person");
    }
    return out;
  }
}

/** The strongest verdict over a candidate's matches. */
export function duplicateVerdict(matches: DuplicateMatch[]): "duplicate" | "likely" | "check" | "new" {
  if (matches.some((m) => m.strength === "identity" && m.kind !== "waitlist")) return "duplicate";
  if (matches.some((m) => m.strength === "name" || (m.strength === "identity" && m.kind === "waitlist"))) return "likely";
  if (matches.length) return "check";
  return "new";
}
