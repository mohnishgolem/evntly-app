import type { ListingDraft } from "@/lib/vendor-journey/draft";

// Shared shapes for the discovery engine. A "candidate" is a business we
// might prepare a research preview for; a "preview" is what the engine
// produced for it, with a source for every field it filled.
//
// A preview is research, not a listing and not consent. It becomes a
// claimable draft only through promote.ts, with the owner's permission
// documented (see consent.ts).

export type SourceId = "existing_prospects" | "website" | "search_api" | "abn_lookup" | "csv_import" | "osm" | "directory" | "recovery_queue";

export type EvidenceMethod =
  | "prospect_record" // our own vendor_prospects row
  | "csv_import" // researcher's CSV (lead-finder skill output)
  | "recovery_pack" // Sai's recovery pack (what the owner told us in a thread)
  | "osm" // OpenStreetMap (© OpenStreetMap contributors, ODbL)
  | "html_title"
  | "html_meta"
  | "json_ld"
  | "page_text"
  | "page_link"
  | "abn_lookup"
  | "search_result"
  | "research_notes" // a person's research from public pages (recovery pack, Phase 4c), with its URL
  | "derived"; // computed from other evidence (e.g. category from keywords)

export type Evidence = {
  field: string;
  value: string;
  source_url: string | null;
  fetched_at: string;
  method: EvidenceMethod;
};

export type Candidate = {
  source: SourceId;
  businessName: string;
  tradingName?: string | null;
  personName?: string | null;
  categoryHint?: string | null;
  suburb?: string | null;
  website?: string | null;
  instagram?: string | null;
  email?: string | null;
  phone?: string | null;
  abn?: string | null;
  sourceUrl?: string | null;
  notes?: string | null;
  /** vendor_prospects.id when the candidate is an existing prospect. */
  prospectId?: string | null;
  /** Consent facts from the prospect record, read as evidence only. */
  /** vendor_recovery_queue.id when it came from the recovery queue. */
  queueId?: string | null;
  /** Event types the owner told us (recovery pack), used alongside their site. */
  eventTypesHint?: string[];
  /** The address the claim would be locked to, and where it came from. */
  ownerEmail?: string | null;
  ownerEmailSource?: "owner_provided" | "published" | null;
  /** Evidence of an explicit yes to us preparing a draft. An admin confirms it. */
  proposedPermission?: string | null;
  /** Sai's drafted messages for this person ([CLAIM LINK] placeholder). */
  packMessages?: string[];
  /** Researched facts from public pages (Phase 4c), each with its source. */
  research?: import("./recovery").PackResearch | null;
  prospect?: {
    stage: string;
    consent_basis: string;
    consent_note: string | null;
    do_not_contact: boolean;
    replied_at: string | null;
  } | null;
};

export type ServiceAreaVerdict = { verdict: "sydney" | "outside" | "unknown"; matched: string[]; note: string };
export type ActivityVerdict = { verdict: "active" | "stale" | "unknown"; lastSeen: string | null; note: string };
export type Classification = { category: string | null; confidence: number; matched: string[] };

export type DuplicateKind = "prospect" | "preview" | "listing" | "draft" | "waitlist" | "account";
export type DuplicateMatch = {
  kind: DuplicateKind;
  recordId: string;
  label: string;
  matchedOn: "website_domain" | "email_domain" | "instagram" | "abn" | "email" | "business_name" | "trading_name" | "person_name" | "similar_name";
  strength: "identity" | "name" | "person" | "possible";
};

export type ConsentStatus = {
  status: "none" | "documented" | "do_not_contact";
  /** What we may do now, in plain words for the admin. */
  summary: string;
  /** Lines of evidence (prospect record, outreach notes). Never inferred from a published address. */
  evidence: string[];
  /** May we prepare a claimable draft? Only with documented permission. */
  canPromote: boolean;
};

export type ResearchPreview = {
  source: SourceId;
  prospectId: string | null;
  businessName: string;
  tradingName: string | null;
  personName: string | null;
  website: string | null;
  instagram: string | null;
  abn: string | null;
  category: string | null;
  data: ListingDraft;
  evidence: Evidence[];
  confidence: number;
  missingFields: string[];
  needsConfirmation: string[];
  serviceArea: ServiceAreaVerdict;
  activity: ActivityVerdict;
  classification: Classification;
  duplicates: DuplicateMatch[];
  consent: ConsentStatus;
  /** Why the engine would not prepare this one (outside Sydney, duplicate…). Null = eligible for review. */
  skipReason: string | null;
  queueId: string | null;
  proposedPermission: string | null;
  ownerEmail: string | null;
  ownerEmailSource: "owner_provided" | "published" | null;
  packMessages: string[];
  /**
   * An email published on the business's OWN website whose domain is that
   * website's, and the page it's on. For business-email verification only
   * (#109 / 20261205: business_email_trust decides); never used to contact.
   */
  businessEmail: string | null;
  businessEmailEvidenceUrl: string | null;
  warnings: string[];
  writer: "deterministic" | "llm" | "research";
  costCents: number;
  fetches: number;
  durationMs: number;
};
