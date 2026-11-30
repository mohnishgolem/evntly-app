import type { RunConfig } from "./engine";
import type { SourceId } from "./types";

// Run limits from the environment, with safe defaults. Every number has a
// hard ceiling the database also enforces (20261204090000_vendor_discovery).

export const HARD_DAILY_CAP = 100; // vendor_research_previews_guard
export const HARD_RUN_CAP = 100; // vendor_discovery_runs.business_limit
export const HARD_SPEND_CAP_CENTS = 5000; // vendor_discovery_runs.spend_cap_cents

const int = (v: string | undefined, fallback: number, max: number) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
};

export function discoveryLimits(env: Record<string, string | undefined> = process.env) {
  return {
    dailyLimit: int(env.DISCOVERY_DAILY_LIMIT, 40, HARD_DAILY_CAP),
    runLimit: int(env.DISCOVERY_RUN_LIMIT, 20, HARD_RUN_CAP),
    /** Cents per run for paid calls (LLM writer, search API). 0 = nothing paid. */
    spendCapCents: int(env.DISCOVERY_SPEND_CAP_CENTS, 0, HARD_SPEND_CAP_CENTS),
  };
}

/** Which sources can run here, and why the others can't. */
export function sourceAvailability(env: Record<string, string | undefined> = process.env): { id: SourceId; label: string; enabled: boolean; note: string }[] {
  return [
    { id: "existing_prospects", label: "Existing prospects", enabled: true, note: "vendor_prospects (read only)" },
    { id: "website", label: "Official websites", enabled: true, note: "robots.txt respected, 2 s per host, 3 pages per business" },
    { id: "csv_import", label: "Research CSV", enabled: true, note: "lead-finder skill output" },
    { id: "osm", label: "OpenStreetMap (free)", enabled: true, note: "Overpass API, no key; one query per category per run" },
    {
      id: "directory",
      label: "Directory pages (free)",
      enabled: !!env.DISCOVERY_DIRECTORY_URLS,
      note: env.DISCOVERY_DIRECTORY_URLS ? "Public directory pages, within robots.txt" : "Off: list pages in DISCOVERY_DIRECTORY_URLS",
    },
    { id: "recovery_queue", label: "Recovery queue", enabled: true, note: "Interested prospects from the recovery pack" },
    {
      id: "search_api",
      label: "Search API",
      enabled: !!env.BRAVE_SEARCH_API_KEY,
      note: env.BRAVE_SEARCH_API_KEY ? "Brave Search API" : "Off: set BRAVE_SEARCH_API_KEY (US$5 per 1,000 requests, US$5 free credit a month)",
    },
    {
      id: "abn_lookup",
      label: "ABN Lookup",
      enabled: !!env.ABN_LOOKUP_GUID,
      note: env.ABN_LOOKUP_GUID ? "ABR web services" : "Off: set ABN_LOOKUP_GUID (free from abr.business.gov.au)",
    },
  ];
}

export function runConfigFor(input: { dryRun: boolean; sources: SourceId[]; limit: number; usedToday: number }, env: Record<string, string | undefined> = process.env): RunConfig {
  const l = discoveryLimits(env);
  const available = new Set(sourceAvailability(env).filter((s) => s.enabled).map((s) => s.id));
  return {
    dryRun: input.dryRun,
    sources: input.sources.filter((s) => available.has(s)),
    businessLimit: Math.max(1, Math.min(input.limit, l.runLimit)),
    dailyRemaining: Math.max(0, l.dailyLimit - input.usedToday),
    maxPagesPerBusiness: 3,
    spendCapCents: l.spendCapCents,
    fetchWebsites: available.has("website") && input.sources.includes("website"),
  };
}
