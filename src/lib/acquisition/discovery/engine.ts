import { isLaunchCategory } from "@/lib/config";
import { BUILDER_STEPS, EMPTY_DRAFT, stepComplete, type ListingDraft } from "@/lib/vendor-journey/draft";
import { activity } from "./activity";
import { categoryFromHint, classify } from "./classify";
import { consentStatus, notesAbout } from "./consent";
import { extractFacts } from "./extract";
import type { PoliteFetcher } from "./fetcher";
import { duplicateVerdict, type Identity } from "./match";
import { instagramHandle, normalizeAbn, websiteDomain } from "./normalize";
import { sanitizeHtml, type CleanPage } from "./sanitize";
import { primaryPlace, serviceArea } from "./service-area";
import type { AbnAdapter } from "./sources";
import type { Candidate, DuplicateMatch, Evidence, ResearchPreview, SourceId } from "./types";
import { deterministicDescription, type LlmWriter } from "./writer";

// One discovery run: candidates in, research previews out. Pure apart from
// the injected dependencies (fetcher, duplicate lookup, optional adapters),
// so a dry run is the same code with nothing saved.
//
// Limits: `businessLimit` per run (and whatever is left of the daily limit),
// `maxPagesPerBusiness` fetched per site, `spendCapCents` for anything paid
// (the LLM writer, search queries). When the next paid call could pass the
// cap, the run stops using it (the deterministic writer takes over).

export type RunConfig = {
  dryRun: boolean;
  sources: SourceId[];
  businessLimit: number;
  dailyRemaining: number;
  maxPagesPerBusiness: number;
  spendCapCents: number;
  /** Fetch official websites to verify and enrich (the 'website' source). */
  fetchWebsites: boolean;
};

export const DEFAULT_RUN_CONFIG: RunConfig = {
  dryRun: true,
  sources: ["existing_prospects", "website", "csv_import"],
  businessLimit: 20,
  dailyRemaining: 50,
  maxPagesPerBusiness: 3,
  spendCapCents: 0,
  fetchWebsites: true,
};

export type RunDeps = {
  fetcher: Pick<PoliteFetcher, "get"> & { requests?: number };
  findDuplicates: (c: Identity, exclude?: { kind: "prospect"; id: string }) => Promise<DuplicateMatch[]> | DuplicateMatch[];
  outreachNotes?: { file: string; text: string }[];
  llmWriter?: LlmWriter | null;
  abn?: AbnAdapter | null;
  now?: () => Date;
  clock?: () => number;
};

export type RunResult = {
  previews: ResearchPreview[];
  counts: Record<string, number>;
  costCents: number;
  durationMs: number;
  fetches: number;
  stopped: "finished" | "stopped_limit" | "stopped_spend";
};

const OPTIONAL_STEPS = new Set(["about", "packages", "review"]);

function confidenceOf(p: { siteOk: boolean; nameOnSite: boolean; categoryConf: number; area: string; act: string; contact: boolean; abn: boolean }) {
  const score =
    (p.siteOk ? 0.25 : 0) +
    (p.nameOnSite ? 0.1 : 0) +
    p.categoryConf * 0.2 +
    (p.area === "sydney" ? 0.2 : p.area === "unknown" ? 0.05 : 0) +
    (p.act === "active" ? 0.1 : p.act === "unknown" ? 0.03 : 0) +
    (p.contact ? 0.1 : 0) +
    (p.abn ? 0.05 : 0);
  return Math.round(Math.min(1, score) * 1000) / 1000;
}

/** A plain http(s) URL for the business's own site; social and link-in-bio pages aren't one. */
export function officialSite(website: string | null | undefined): string | null {
  const v = (website ?? "").trim();
  if (!v || /(^|\.)(instagram|facebook|tiktok)\.com|linktr\.ee/i.test(v)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|protonmail|proton|bigpond|optusnet|tpg|iinet|westnet|dodo)\./i;

/** The first email on their own site whose domain is the site's domain (subdomains allowed). */
export function officialBusinessEmail(evidence: Evidence[], site: string | null): { email: string; url: string } | null {
  const dom = websiteDomain(site);
  if (!dom) return null;
  for (const e of evidence) {
    if (e.field !== "email" || !e.source_url || !["page_link", "page_text"].includes(e.method)) continue;
    if (websiteDomain(e.source_url) !== dom) continue; // evidence page must be on the official site
    const emailDomain = e.value.split("@")[1]?.toLowerCase() ?? "";
    if (FREE_MAIL.test(emailDomain)) continue;
    if (emailDomain === dom || emailDomain.endsWith(`.${dom}`) || dom.endsWith(`.${emailDomain}`)) return { email: e.value.toLowerCase(), url: e.source_url };
  }
  return null;
}

export async function prepareOne(c: Candidate, cfg: RunConfig, deps: RunDeps, budget: { spentCents: number }): Promise<ResearchPreview> {
  const clock = deps.clock ?? Date.now;
  const now = deps.now ?? (() => new Date());
  const started = clock();
  const evidence: Evidence[] = [];
  const warnings: string[] = [];
  const at = now().toISOString();
  const recordMethod: Evidence["method"] =
    c.source === "existing_prospects" ? "prospect_record" : c.source === "search_api" ? "search_result" : c.source === "recovery_queue" ? "recovery_pack" : c.source === "osm" ? "osm" : c.source === "directory" ? "search_result" : "csv_import";
  const fromRecord = (field: string, value: string | null | undefined) => {
    if (value) evidence.push({ field, value: value.slice(0, 300), source_url: c.sourceUrl ?? null, fetched_at: at, method: recordMethod });
  };
  fromRecord("businessName", c.businessName);
  fromRecord("category", c.categoryHint);
  fromRecord("suburb", c.suburb);
  fromRecord("website", c.website);
  fromRecord("instagram", c.instagram);
  for (const e of c.eventTypesHint ?? []) fromRecord("eventTypes", `${e} (owner told us)`);

  // 1. Official website (robots.txt respected, untrusted content sanitised).
  const pages: CleanPage[] = [];
  const fetchedAt = new Map<string, string>();
  let fetches = 0;
  const site = officialSite(c.website);
  if (site && cfg.fetchWebsites && cfg.sources.includes("website")) {
    const home = await deps.fetcher.get(site);
    fetches++;
    if (home.ok) {
      const page = sanitizeHtml(home.body, home.url);
      pages.push(page);
      fetchedAt.set(page.url, home.fetchedAt);
      const facts = extractFacts(pages, (u) => fetchedAt.get(u) ?? at);
      for (const next of facts.nextPages.slice(0, Math.max(0, cfg.maxPagesPerBusiness - 1))) {
        const r = await deps.fetcher.get(next);
        fetches++;
        if (r.ok) {
          const p = sanitizeHtml(r.body, r.url);
          pages.push(p);
          fetchedAt.set(p.url, r.fetchedAt);
        }
      }
    } else {
      warnings.push(`Website not read (${home.reason}${home.ok === false && home.status ? ` ${home.status}` : ""}): ${home.url}`);
    }
  } else if (!site) {
    warnings.push(c.website ? "Only a social profile on file; no official website to verify." : "No website on file.");
  }
  for (const p of pages) if (p.suspicious.length) warnings.push(`Page text looked like instructions to an AI and was ignored: "${p.suspicious[0]}" (${p.url})`);

  const facts = extractFacts(pages, (u) => fetchedAt.get(u) ?? at);
  evidence.push(...facts.evidence);
  const abn = normalizeAbn(c.abn) ?? facts.abn;

  // 2. ABN Lookup (only when configured).
  let abnArea: string | null = null;
  let abnEntity: string | null = null;
  if (abn && deps.abn && cfg.sources.includes("abn_lookup")) {
    try {
      const d = await deps.abn.lookup(abn);
      if (d) {
        abnEntity = d.entityName || null;
        evidence.push(...deps.abn.evidence(d, at));
        if (!/active/i.test(d.status)) warnings.push(`ABN ${abn} is ${d.status}.`);
        abnArea = d.state && d.postcode ? `${d.state} ${d.postcode}` : null;
      }
    } catch {
      warnings.push("ABN Lookup failed.");
    }
  }

  // 3. Category, service area, activity.
  const pageText = pages.map((p) => p.text).join("\n");
  const heads = pages.map((p) => `${p.title}\n${p.metaDescription}`).join("\n");
  const classification = classify(
    [
      { text: heads, weight: 3 },
      { text: pageText, weight: 1 },
      { text: c.notes ?? "", weight: 1 },
    ],
    c.categoryHint,
  );
  if (classification.category && classification.matched.length) {
    evidence.push({ field: "category", value: `${classification.category} (${classification.matched.join(", ")})`, source_url: pages[0]?.url ?? c.sourceUrl ?? null, fetched_at: at, method: "derived" });
  }
  // Phase 4c: what a person researched from public pages, as evidence with its URL.
  const research = c.research ?? null;
  const researchUrl = research?.sources[0] ?? null;
  if (research) {
    if (research.about) evidence.push({ field: "bio", value: "Description prepared from public pages (research notes)", source_url: researchUrl, fetched_at: at, method: "research_notes" });
    for (const a of research.serviceAreas) evidence.push({ field: "serviceArea", value: a, source_url: researchUrl, fetched_at: at, method: "research_notes" });
    if (research.abn) evidence.push({ field: "abn", value: research.abn.abn, source_url: /^https:\/\//.test(research.abn.foundAt) ? research.abn.foundAt : researchUrl, fetched_at: at, method: "research_notes" });
    for (const p of research.packages) evidence.push({ field: "package", value: p.name, source_url: researchUrl, fetched_at: at, method: "research_notes" });
  }
  const area = serviceArea([pageText, heads, c.suburb ?? "", abnArea ? `NSW ${abnArea.replace(/^NSW\s*/, "")}` : "", ...(research?.serviceAreas ?? [])]);
  if (area.verdict !== "unknown") evidence.push({ field: "serviceArea", value: area.note, source_url: pages[0]?.url ?? c.sourceUrl ?? null, fetched_at: at, method: pages.length ? "page_text" : recordMethod });
  const act = activity(pages.map((p) => p.text), now());

  // 4. Duplicates (every source; the candidate's own prospect row excluded).
  const instagram = instagramHandle(c.instagram) ?? facts.instagram;
  const identity: Identity = {
    businessName: c.businessName,
    tradingName: c.tradingName ?? (facts.businessName && facts.businessName.toLowerCase() !== c.businessName.toLowerCase() ? facts.businessName : null),
    personName: c.personName,
    website: site,
    instagram,
    abn,
    email: c.email ?? facts.emails[0] ?? null,
  };
  const duplicates = await deps.findDuplicates(identity, c.prospectId ? { kind: "prospect", id: c.prospectId } : undefined);

  // 5. Consent: evidence only.
  const consent = consentStatus(c, notesAbout(c, deps.outreachNotes ?? []));

  // 6. The listing preview (ListingDraft shape). No prices, no packages, no photos.
  const category = classification.category ?? categoryFromHint(c.categoryHint);
  // The business's own suburb when it's a Sydney place, else the first Sydney place their pages name.
  // Order: the street address on their own site, the suburb they told us or
  // our record holds (owner-given beats search-found), then the first Sydney
  // place their pages name.
  const addressPlace = facts.addressSuburb && serviceArea([facts.addressSuburb]).verdict === "sydney" ? facts.addressSuburb : null;
  const ownSuburb = c.suburb && serviceArea([c.suburb]).verdict === "sydney" ? primaryPlace(serviceArea([c.suburb])) : null;
  const place = addressPlace ?? ownSuburb ?? primaryPlace(area);
  // A researched suburb their own pages never mention is a guess: flag it.
  const suburbUnconfirmed = !addressPlace && !!ownSuburb && pages.length > 0 && !new RegExp(`\\b${ownSuburb.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(pageText);
  const siteName =
    ["csv_import", "search_api", "osm", "directory"].includes(c.source) && facts.businessName && facts.businessName.length >= 3 && !/^[a-z0-9-]+$/.test(facts.businessName) && facts.businessName.toLowerCase() !== c.businessName.toLowerCase()
      ? facts.businessName.replace(/\s*[|–—-]\s.*$/, "").replace(/&amp;/g, "&").trim()
      : null;
  if (siteName) warnings.push(`Their site calls the business "${siteName}" (researched as "${c.businessName}").`);
  const writerFacts = { businessName: siteName ?? c.businessName, category, place, serviceArea: area.verdict, eventTypes: [...new Set([...(c.eventTypesHint ?? []), ...facts.eventTypes])] };
  let bio = research?.about ?? deterministicDescription(writerFacts);
  let writer: ResearchPreview["writer"] = research?.about ? "research" : "deterministic";
  let costCents = 0;
  if (!research?.about && deps.llmWriter && budget.spentCents + deps.llmWriter.maxCostCents <= cfg.spendCapCents) {
    const r = await deps.llmWriter.write(writerFacts);
    if (r) {
      budget.spentCents += r.costCents;
      costCents += r.costCents;
      if (r.text.length >= 40) {
        bio = r.text;
        writer = "llm";
      }
    }
  }
  evidence.push({ field: "bio", value: `Written by the ${writer} writer from the evidence above; the owner edits it`, source_url: null, fetched_at: at, method: "derived" });

  const data: ListingDraft = {
    ...EMPTY_DRAFT,
    serviceType: category && isLaunchCategory(category) ? category : "",
    // A researched (CSV/search/OSM) name gives way to the name on their own site.
    businessName: (siteName ?? c.businessName).slice(0, 120),
    city: (place ?? "").slice(0, 120),
    eventTypes: [...new Set([...(c.eventTypesHint ?? []), ...facts.eventTypes])],
    pricingModel: "quote",
    bio,
    bioSource: "assisted",
    instagram: instagram ? `@${instagram}` : "",
    website: site ? site.slice(0, 200) : "",
    packages: [],
    // Phase 4a: every Sydney place their own pages name, and the ABN their
    // site prints (with the registered name when ABN Lookup answered). The
    // owner confirms both; nothing here is saved as theirs until they do.
    serviceAreas:
      area.verdict === "sydney"
        ? [...new Set([...(research?.serviceAreas ?? []), ...area.matched.filter((m) => !m.startsWith("NSW")).map(titleCasePlace)])].slice(0, 12)
        : (research?.serviceAreas ?? []).slice(0, 12),
    ...(research?.packages.length ? { preparedPackages: research.packages } : {}),
    ...(!abn && research?.abn ? { abnCandidate: research.abn } : {}),
    ...(abn
      ? {
          abnCandidate: {
            abn,
            entityName: abnEntity ?? "",
            foundAt: evidence.find((e) => e.field === "abn" && e.source_url)?.source_url ?? (abnEntity ? "ABN Lookup" : ""),
          },
        }
      : {}),
  };

  const missingFields = [
    ...BUILDER_STEPS.filter((s) => !OPTIONAL_STEPS.has(s.id) && s.id !== "pricing" && !stepComplete(s.id, data)).map((s) => s.id),
    "pricing (owner sets)",
    "packages (owner sets)",
    "photos (owner uploads; we never copy theirs)",
    "abn (owner confirms at claim)",
  ];
  const confirmedOnSite = new Set(evidence.filter((e) => e.method !== recordMethod && e.method !== "derived").map((e) => e.field));
  const needsConfirmation = [
    ...(!confirmedOnSite.has("businessName") ? ["businessName"] : []),
    ...(classification.confidence < 0.5 ? ["category"] : []),
    ...(area.verdict !== "sydney" ? ["serviceArea"] : []),
    ...(!data.city || suburbUnconfirmed ? ["city"] : []),
    ...(act.verdict !== "active" ? ["activity"] : []),
    ...(data.eventTypes.length === 0 ? ["eventTypes"] : []),
    "bio",
  ];

  const businessEmail = officialBusinessEmail(evidence, site);
  const dupVerdict = duplicateVerdict(duplicates);
  const skipReason =
    consent.status === "do_not_contact"
      ? "Do not contact"
      : dupVerdict === "duplicate"
        ? `Already on Evntly: ${duplicates.find((d) => d.strength === "identity")!.kind} "${duplicates.find((d) => d.strength === "identity")!.label}"`
        : area.verdict === "outside"
          ? `Outside Greater Sydney (${area.note})`
          : act.verdict === "stale"
            ? `Looks inactive (${act.note})`
            : null;
  if (category === "venue") warnings.push("Venues are hidden on Evntly for now; the preview has no category until venues launch.");

  return {
    source: c.source,
    prospectId: c.prospectId ?? null,
    businessName: c.businessName,
    tradingName: identity.tradingName ?? null,
    personName: c.personName ?? null,
    website: site,
    instagram,
    abn,
    category,
    data,
    evidence,
    confidence: confidenceOf({
      siteOk: pages.length > 0,
      nameOnSite: confirmedOnSite.has("businessName"),
      categoryConf: classification.confidence,
      area: area.verdict,
      act: act.verdict,
      contact: !!(instagram || facts.emails.length || c.email || c.phone),
      abn: !!abn,
    }),
    missingFields,
    needsConfirmation,
    serviceArea: area,
    activity: act,
    classification,
    duplicates,
    consent,
    skipReason,
    queueId: c.queueId ?? null,
    proposedPermission: consent.status === "do_not_contact" ? null : (c.proposedPermission ?? null),
    ownerEmail: c.ownerEmail ?? null,
    ownerEmailSource: c.ownerEmailSource ?? null,
    packMessages: c.packMessages ?? [],
    businessEmail: businessEmail?.email ?? null,
    businessEmailEvidenceUrl: businessEmail?.url ?? null,
    warnings,
    writer,
    costCents,
    fetches,
    durationMs: clock() - started,
  };
}

export async function runDiscovery(candidates: Candidate[], cfg: RunConfig, deps: RunDeps): Promise<RunResult> {
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const limit = Math.max(0, Math.min(cfg.businessLimit, cfg.dailyRemaining));
  const budget = { spentCents: 0 };
  const previews: ResearchPreview[] = [];
  const seen = new Set<string>();
  let stopped: RunResult["stopped"] = "finished";
  for (const c of candidates) {
    if (!cfg.sources.includes(c.source)) continue;
    if (previews.length >= limit) {
      stopped = "stopped_limit";
      break;
    }
    // Same business twice in one batch (by domain, handle or name).
    const key = websiteDomain(c.website) ?? instagramHandle(c.instagram) ?? c.businessName.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    previews.push(await prepareOne(c, cfg, deps, budget));
    if (cfg.spendCapCents > 0 && budget.spentCents >= cfg.spendCapCents) stopped = "stopped_spend";
  }
  const counts: Record<string, number> = { candidates: candidates.length, prepared: previews.length };
  for (const p of previews) {
    const k = p.skipReason ? "skipped" : "eligible_for_review";
    counts[k] = (counts[k] ?? 0) + 1;
    counts[`duplicate_${duplicateVerdict(p.duplicates)}`] = (counts[`duplicate_${duplicateVerdict(p.duplicates)}`] ?? 0) + 1;
    counts[`area_${p.serviceArea.verdict}`] = (counts[`area_${p.serviceArea.verdict}`] ?? 0) + 1;
    counts[`consent_${p.consent.status}`] = (counts[`consent_${p.consent.status}`] ?? 0) + 1;
  }
  return {
    previews,
    counts,
    costCents: budget.spentCents,
    durationMs: clock() - started,
    fetches: previews.reduce((s, p) => s + p.fetches, 0),
    stopped,
  };
}

/** "parramatta" -> "Parramatta", "sydney cbd" -> "Sydney CBD" (same as primaryPlace). */
function titleCasePlace(p: string) {
  return p.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bCbd\b/, "CBD");
}
