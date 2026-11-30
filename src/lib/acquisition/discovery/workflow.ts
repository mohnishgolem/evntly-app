import type { SupabaseClient } from "@supabase/supabase-js";
import { hashInviteToken } from "@/lib/founding/tokens";
import { parseDraft } from "@/lib/vendor-journey/draft";
import { PRIORITY_CATEGORIES } from "./classify";
import { runDiscovery, type RunConfig, type RunDeps, type RunResult } from "./engine";
import type { PoliteFetcher } from "./fetcher";
import { directoryCandidates, directorySeedsFromEnv, osmCandidates } from "./free-sources";
import { invitationDraft } from "./invitation";
import { websiteDomain } from "./normalize";
import { candidateFromQueue, parseRecoveryPack, queueSummary, type QueueRow } from "./recovery";
import { candidateFromProspect, candidatesFromCsv, type ProspectRow } from "./sources";
import { finishRun, logDiscoveryEvent, savePreview, saveQueueRows, startRun } from "./store";
import type { Candidate } from "./types";

// The workspace's steps without the web layer: the admin server actions
// (src/lib/actions/admin-discovery.ts) check the admin session (MFA) and then
// call these; the end-to-end journey test calls the same functions against
// the local stack. Nothing here sends a message.

type Db = SupabaseClient;
export type RunMode = "prospects" | "queue" | "csv" | "auto";

export const PROSPECT_COLS =
  "id, business_name, category, suburb, website, email, instagram, phone, source_url, notes, stage, consent_basis, consent_note, do_not_contact, replied_at";

/** Who to research, for each run mode. Businesses with a live preview are skipped. */
export async function collectCandidates(
  db: Db,
  mode: RunMode,
  input: { csvText?: string; categories?: string[]; fetcher: Pick<PoliteFetcher, "get"> },
): Promise<{ candidates: Candidate[]; notes: string[]; error?: string }> {
  const notes: string[] = [];
  let candidates: Candidate[] = [];
  const { data: covered } = await db.from("vendor_research_previews").select("prospect_id, website_domain").not("status", "in", "(rejected,duplicate)");
  const skipProspects = new Set((covered ?? []).map((r) => r.prospect_id as string | null).filter(Boolean));
  const skipDomains = new Set((covered ?? []).map((r) => r.website_domain as string | null).filter(Boolean));

  if (mode === "csv") {
    const text = input.csvText ?? "";
    if (!text.trim()) return { candidates, notes, error: "Choose a CSV file or paste the rows." };
    if (text.length > 500_000) return { candidates, notes, error: "That file is too large (500 KB max)." };
    const parsed = candidatesFromCsv(text, 100);
    candidates = parsed.candidates;
    notes.push(...parsed.errors.slice(0, 10));
  } else if (mode === "auto") {
    const wanted = (input.categories ?? []).filter((c) => PRIORITY_CATEGORIES.includes(c as never));
    const categories = wanted.length ? wanted : ["celebrant", "florist", "makeup_artist", "cakes_desserts", "event_planner", "decorator", "venue"];
    const osm = await osmCandidates(input.fetcher, categories);
    const dir = await directoryCandidates(input.fetcher, directorySeedsFromEnv());
    candidates = [...osm.candidates, ...dir.candidates];
    notes.push(...osm.errors, ...dir.errors);
  } else if (mode === "queue") {
    const { data: queue, error } = await db
      .from("vendor_recovery_queue")
      .select("*")
      .eq("kind", "interested_prospect")
      .eq("status", "open")
      .order("priority")
      .limit(200);
    if (error) return { candidates, notes, error: "Couldn't read the recovery queue (is it imported?)." };
    const ids = (queue ?? []).map((q) => q.prospect_id as string | null).filter((v): v is string => !!v);
    const { data: prospects } = ids.length ? await db.from("vendor_prospects").select(PROSPECT_COLS).in("id", ids) : { data: [] };
    const byId = new Map(((prospects ?? []) as ProspectRow[]).map((p) => [p.id, p]));
    candidates = ((queue ?? []) as (QueueRow & { id: string })[])
      .filter((q) => !q.prospect_id || !skipProspects.has(q.prospect_id))
      .map((q) => {
        const p = q.prospect_id ? byId.get(q.prospect_id) : undefined;
        const c = candidateFromQueue(q, p ? candidateFromProspect(p).prospect : null);
        // The prospect record fills what the pack left out (website, email).
        return c && p ? { ...c, website: c.website ?? p.website, instagram: c.instagram ?? p.instagram, email: p.email, phone: p.phone } : c;
      })
      .filter((c): c is Candidate => !!c);
  } else {
    const { data, error } = await db
      .from("vendor_prospects")
      .select(PROSPECT_COLS)
      .eq("do_not_contact", false)
      .order("replied_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(300);
    if (error) return { candidates, notes, error: "Couldn't read prospects." };
    candidates = ((data ?? []) as ProspectRow[]).filter((p) => !skipProspects.has(p.id)).map(candidateFromProspect);
  }
  candidates = candidates.filter((c) => {
    const d = c.website ? websiteDomain(c.website) : null;
    return !d || !skipDomains.has(d);
  });
  return { candidates, notes };
}

/** Research the candidates; unless it's a dry run, save the run and every preview. */
export async function runAndSave(
  db: Db,
  actor: string,
  candidates: Candidate[],
  cfg: RunConfig,
  deps: RunDeps,
): Promise<{ result: RunResult; runId: string | null; outcomes: Record<string, number>; previewIds: string[]; error?: string }> {
  const result = await runDiscovery(candidates, cfg, deps);
  const outcomes: Record<string, number> = {};
  const previewIds: string[] = [];
  if (cfg.dryRun) return { result, runId: null, outcomes, previewIds };
  const runId = await startRun(db, actor, cfg);
  if (!runId) return { result, runId, outcomes, previewIds, error: "Couldn't start the run (is migration 20261204090000 applied?)." };
  for (const p of result.previews) {
    const { id, outcome } = await savePreview(db, runId, actor, p);
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    if (id) previewIds.push(id);
  }
  await finishRun(db, runId, actor, result, (outcomes.created ?? 0) + (outcomes.refreshed ?? 0));
  return { result, runId, outcomes, previewIds };
}

/** The recovery-pack import: check-only by default; commit writes (upsert on the dedupe key). */
export async function importQueue(db: Db | null, actor: string, text: string, commit: boolean, fileName: string) {
  const { rows, errors, duplicates } = parseRecoveryPack(text);
  const summary = queueSummary(rows);
  if (!commit || !rows.length) return { rows, errors, duplicates, summary, written: 0, failed: [] as string[] };
  if (!db) return { rows, errors, duplicates, summary, written: 0, failed: ["Not configured."] };
  const { written, failed } = await saveQueueRows(db, actor, rows, fileName);
  return { rows, errors, duplicates, summary, written, failed };
}

export type PreparedLink = { previewId: string; business: string; link?: string; draftId?: string | null; messages: string[]; error?: string };

/** Same input as #109's adminCreateAssistedDraft; the action passes that function itself. */
export type CreateDraft = (input: {
  draft: unknown;
  email: string;
  emailSource?: "owner_provided" | "published";
  prospectId?: string;
  businessEmail?: string;
  businessEmailEvidenceUrl?: string;
  permissionNote: string;
  permissionDate: string;
  confirmPermission: boolean;
}) => Promise<{ success?: boolean; link?: string; error?: string } | null>;

/**
 * Confirmed permission → claimable drafts. For each preview: record the
 * confirmed permission and approve it, create the draft through #109
 * (createDraft = adminCreateAssistedDraft → prepare_assisted_draft, which also
 * stores the business email for verification), mark it promoted, and return
 * the link with the personalised messages. The caller has checked that an
 * admin ticked "I've checked each quoted yes".
 */
export async function confirmAndPrepare(db: Db, actor: string, ids: string[], createDraft: CreateDraft): Promise<PreparedLink[]> {
  const { data: rows } = await db
    .from("vendor_research_previews")
    .select(
      "id, business_name, prospect_id, queue_id, data, evidence, category, status, consent_status, proposed_permission, permission_evidence, permission_at, owner_email, owner_email_source, service_area, business_email, business_email_evidence_url",
    )
    .in("id", ids);
  const { data: queue } = await db
    .from("vendor_recovery_queue")
    .select("id, messages")
    .in("id", (rows ?? []).map((r) => r.queue_id as string | null).filter((v): v is string => !!v));
  const packMessages = new Map((queue ?? []).map((q) => [q.id as string, (q.messages as string[]) ?? []]));
  const today = new Date().toISOString().slice(0, 10);
  const prepared: PreparedLink[] = [];

  for (const r of rows ?? []) {
    const business = r.business_name as string;
    const fail = (error: string) => prepared.push({ previewId: r.id as string, business, messages: [], error });
    if (r.consent_status === "do_not_contact") {
      fail("Do not contact.");
      continue;
    }
    if (r.status !== "needs_review" && r.status !== "approved") {
      fail(`Status is ${r.status}.`);
      continue;
    }
    const evidence = (r.permission_evidence as string | null) ?? (r.proposed_permission as string | null);
    if (!evidence) {
      fail("No permission evidence. Record the owner's yes first.");
      continue;
    }
    if (r.service_area === "outside") {
      fail("Outside Greater Sydney: check before preparing.");
      continue;
    }

    // 1. Record the confirmed permission and approve the preview.
    const note = `${evidence}`.slice(0, 900) + ` (confirmed by an admin ${today})`;
    const { error: upErr } = await db
      .from("vendor_research_previews")
      .update({
        consent_status: "documented",
        permission_evidence: (r.permission_evidence as string | null) ?? note,
        permission_at: (r.permission_at as string | null) ?? today,
        status: "approved",
        reviewed_by: actor,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", r.id as string)
      .neq("consent_status", "do_not_contact");
    if (upErr) {
      fail("Couldn't record the permission.");
      continue;
    }
    await logDiscoveryEvent(db, { previewId: r.id as string, actor, action: "permission_recorded", note });

    // 2. The claimable draft, through #109.
    const created = await createDraft({
      draft: r.data,
      email: (r.owner_email as string | null) ?? "",
      emailSource: (r.owner_email_source as "owner_provided" | "published" | null) ?? undefined,
      prospectId: (r.prospect_id as string | null) ?? "",
      // Published on their official site: for business-email verification only.
      businessEmail: (r.business_email as string | null) ?? "",
      businessEmailEvidenceUrl: (r.business_email_evidence_url as string | null) ?? "",
      permissionNote: (r.permission_evidence as string | null) ?? note,
      permissionDate: ((r.permission_at as string | null) ?? today).slice(0, 10),
      confirmPermission: true,
    });
    if (!created?.success || !created.link) {
      fail(created?.error ?? "Couldn't prepare the draft.");
      continue;
    }
    const token = created.link.split("/").pop() ?? "";
    const { data: draft } = await db.from("vendor_listing_drafts").select("id").eq("token_hash", hashInviteToken(token)).maybeSingle();
    await db
      .from("vendor_research_previews")
      .update({ status: "promoted", promoted_at: new Date().toISOString(), promoted_draft_id: draft?.id ?? null })
      .eq("id", r.id as string)
      .eq("status", "approved");
    if (r.queue_id) await db.from("vendor_recovery_queue").update({ status: "link_ready" }).eq("id", r.queue_id as string).eq("status", "open");
    await logDiscoveryEvent(db, { previewId: r.id as string, queueId: (r.queue_id as string | null) ?? null, actor, action: "bulk_promoted", note: draft?.id ? `draft ${draft.id}` : null });

    // 3. Sai's drafted messages from the pack when there are any, else the
    // trust-first claim-link messages.
    const fromPack = r.queue_id ? (packMessages.get(r.queue_id as string) ?? []) : [];
    const messages = fromPack.some((m) => m.includes("[CLAIM LINK]"))
      ? fromPack.map((m) => m.replaceAll("[CLAIM LINK]", created.link!))
      : invitationDraft(
          {
            businessName: business,
            evidence: r.evidence as never,
            data: parseDraft(r.data),
            category: r.category as string | null,
            consent: { status: "documented", summary: "", evidence: [], canPromote: true },
          },
          created.link,
        ).messages;
    prepared.push({ previewId: r.id as string, business, link: created.link, draftId: (draft?.id as string | undefined) ?? null, messages });
  }
  return prepared;
}
