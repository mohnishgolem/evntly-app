import { parseCsv } from "@/lib/founding/csv";
import { normalizeAbn } from "./normalize";
import type { Candidate, Evidence } from "./types";

// Where candidates come from. Each source is behind the run config; the
// two that need an outside service stay DISABLED until a key is set:
//   * search_api  — Brave Search API (BRAVE_SEARCH_API_KEY)
//   * abn_lookup  — ABR web services (ABN_LOOKUP_GUID, free registration)
// Without them, new businesses come in through the CSV import (the
// evntly-lead-finder skill's output, researched by a person or an agent
// from permitted sources), and the engine verifies each official website.

// ── existing prospects ──────────────────────────────────────────────────

export type ProspectRow = {
  id: string;
  business_name: string;
  category: string | null;
  suburb: string | null;
  website: string | null;
  email: string | null;
  instagram: string | null;
  phone: string | null;
  source_url: string | null;
  notes: string | null;
  stage: string;
  consent_basis: string;
  consent_note: string | null;
  do_not_contact: boolean;
  replied_at: string | null;
};

export function candidateFromProspect(p: ProspectRow): Candidate {
  return {
    source: "existing_prospects",
    prospectId: p.id,
    businessName: p.business_name.trim(),
    categoryHint: p.category,
    suburb: p.suburb,
    website: p.website,
    instagram: p.instagram,
    email: p.email,
    phone: p.phone,
    sourceUrl: p.source_url,
    notes: p.notes,
    prospect: { stage: p.stage, consent_basis: p.consent_basis, consent_note: p.consent_note, do_not_contact: p.do_not_contact, replied_at: p.replied_at },
  };
}

// ── CSV import (lead-finder output) ─────────────────────────────────────

type CsvField = "businessName" | "tradingName" | "personName" | "categoryHint" | "suburb" | "website" | "instagram" | "email" | "phone" | "abn" | "sourceUrl" | "notes";
const COLS: Record<CsvField, string[]> = {
  businessName: ["business_name", "business name", "business", "name"],
  tradingName: ["trading_name", "trading name"],
  personName: ["person_name", "owner", "contact_name", "contact"],
  categoryHint: ["category", "service", "vendor type"],
  suburb: ["suburb", "location", "area"],
  website: ["website", "site", "url"],
  instagram: ["instagram", "ig", "instagram handle"],
  email: ["email", "public_email", "public email", "business email"],
  phone: ["phone", "mobile"],
  abn: ["abn"],
  sourceUrl: ["source_url", "source url", "source"],
  notes: ["notes", "note"],
};

export function candidatesFromCsv(text: string, max = 100): { candidates: Candidate[]; errors: string[] } {
  const table = parseCsv(text);
  if (!table.length) return { candidates: [], errors: ["The file is empty."] };
  const header = table[0].map((h) => h.trim().toLowerCase());
  const idx = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, header.findIndex((h) => names.includes(h))])) as Record<keyof typeof COLS, number>;
  if (idx.businessName < 0) return { candidates: [], errors: ["Add a business_name column."] };
  const errors: string[] = [];
  const candidates: Candidate[] = [];
  table.slice(1, max + 1).forEach((cells, i) => {
    const get = (k: keyof typeof COLS, len = 300) => {
      const v = idx[k] >= 0 ? cells[idx[k]]?.trim() : "";
      return v ? v.slice(0, len) : null;
    };
    const name = get("businessName", 160);
    if (!name) return void errors.push(`Row ${i + 2}: no business name.`);
    const abnRaw = get("abn", 20);
    candidates.push({
      source: "csv_import",
      businessName: name,
      tradingName: get("tradingName", 160),
      personName: get("personName", 120),
      categoryHint: get("categoryHint", 40),
      suburb: get("suburb", 80),
      website: get("website"),
      instagram: get("instagram", 80),
      email: get("email", 254)?.toLowerCase() ?? null,
      phone: get("phone", 40),
      abn: abnRaw ? normalizeAbn(abnRaw) : null,
      sourceUrl: get("sourceUrl", 500),
      notes: get("notes", 1000),
    });
    if (abnRaw && !normalizeAbn(abnRaw)) errors.push(`Row ${i + 2}: ABN "${abnRaw}" fails the checksum; ignored.`);
  });
  if (table.length - 1 > max) errors.push(`Only the first ${max} rows were read.`);
  return { candidates, errors };
}

// ── search API (disabled until configured) ──────────────────────────────

export type SearchAdapter = { name: "brave"; search(query: string): Promise<{ title: string; url: string; snippet: string }[]>; costCentsPerQuery: number };

/** Brave Search API. Null (disabled) unless BRAVE_SEARCH_API_KEY is set. */
export function searchAdapterFromEnv(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): SearchAdapter | null {
  const key = env.BRAVE_SEARCH_API_KEY;
  if (!key) return null;
  return {
    name: "brave",
    // Brave "Search" plan: US$5 per 1,000 requests (brave.com/search/api).
    costCentsPerQuery: 0.5,
    async search(query) {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&country=AU&count=10`;
      const res = await fetchImpl(url, { headers: { Accept: "application/json", "X-Subscription-Token": key }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return [];
      const json = (await res.json()) as { web?: { results?: { title?: string; url?: string; description?: string }[] } };
      return (json.web?.results ?? []).map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.description ?? "" })).filter((r) => r.url);
    },
  };
}

// Directories, marketplaces and social sites aren't official websites.
const NOT_OFFICIAL = /(facebook|instagram|tiktok|linkedin|youtube|pinterest|yelp|yellowpages|truelocal|hipages|easyweddings|eventheroes|bark|airtasker|gumtree|weddingwire|hitched|google|bing|wikipedia|reddit|abr\.business\.gov\.au)\./i;

export function candidatesFromSearch(results: { title: string; url: string; snippet: string }[], categoryHint: string): Candidate[] {
  return results
    .filter((r) => /^https?:\/\//i.test(r.url) && !NOT_OFFICIAL.test(new URL(r.url).hostname))
    .map((r) => ({
      source: "search_api" as const,
      businessName: r.title.split(/\s+[|–—-]\s+/)[0].trim().slice(0, 120) || new URL(r.url).hostname,
      categoryHint,
      website: new URL(r.url).origin,
      sourceUrl: r.url,
    }));
}

// ── ABN Lookup (disabled until configured) ──────────────────────────────

export type AbnDetails = { abn: string; status: string; entityName: string; businessNames: string[]; state: string | null; postcode: string | null };
export type AbnAdapter = { lookup(abn: string): Promise<AbnDetails | null>; evidence(d: AbnDetails, at: string): Evidence[] };

/** ABR JSON web service. Free; needs a GUID from abr.business.gov.au. Null (disabled) without one. */
export function abnAdapterFromEnv(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): AbnAdapter | null {
  const guid = env.ABN_LOOKUP_GUID;
  if (!guid) return null;
  return {
    async lookup(abn) {
      const url = `https://abr.business.gov.au/json/AbnDetails.aspx?abn=${abn}&guid=${encodeURIComponent(guid)}&callback=cb`;
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return null;
      const body = (await res.text()).replace(/^cb\(|\)$/g, "");
      const j = JSON.parse(body) as { Abn?: string; AbnStatus?: string; EntityName?: string; BusinessName?: string[]; AddressState?: string; AddressPostcode?: string; Message?: string };
      if (!j.Abn) return null;
      return { abn: j.Abn, status: j.AbnStatus ?? "", entityName: j.EntityName ?? "", businessNames: j.BusinessName ?? [], state: j.AddressState || null, postcode: j.AddressPostcode || null };
    },
    evidence(d, at) {
      const src = `https://abr.business.gov.au/ABN/View?abn=${d.abn}`;
      return [
        { field: "abn", value: `${d.abn} (${d.status})`, source_url: src, fetched_at: at, method: "abn_lookup" },
        ...(d.state ? [{ field: "abnState", value: `${d.state} ${d.postcode ?? ""}`.trim(), source_url: src, fetched_at: at, method: "abn_lookup" as const }] : []),
      ];
    },
  };
}
