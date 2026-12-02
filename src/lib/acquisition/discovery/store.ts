import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import type { RunConfig, RunResult } from "./engine";
import type { Identity } from "./match";
import type { QueueRow } from "./recovery";
import type { DuplicateMatch, ResearchPreview } from "./types";

// Saving runs and previews (migration 20261204090000). Service role only:
// every caller is a server action that has already checked for an admin
// session with MFA. Dry runs never reach this file.

export function discoveryDb(): SupabaseClient | null {
  return createAdminClient() as unknown as SupabaseClient | null;
}

type Db = SupabaseClient;

export async function previewsCreatedToday(db: Db): Promise<number> {
  // Sydney calendar day, same as the database guard.
  const sydney = new Date(new Date().toLocaleString("en-US", { timeZone: "Australia/Sydney" }));
  const offset = sydney.getTime() - Date.now();
  const startUtc = new Date(Date.UTC(sydney.getFullYear(), sydney.getMonth(), sydney.getDate()) - offset).toISOString();
  const { count } = await db.from("vendor_research_previews").select("id", { count: "exact", head: true }).gte("created_at", startUtc);
  return count ?? 0;
}

export async function logDiscoveryEvent(db: Db, e: { runId?: string | null; previewId?: string | null; queueId?: string | null; actor: string; action: string; note?: string | null }) {
  const { error } = await db.from("vendor_discovery_events").insert({
    run_id: e.runId ?? null,
    preview_id: e.previewId ?? null,
    queue_id: e.queueId ?? null,
    actor_user_id: e.actor,
    action: e.action,
    note: e.note?.slice(0, 500) ?? null,
  });
  if (error) console.error("[discovery] audit log failed:", error.message);
}

/** The database's duplicate check (discovery_find_duplicates). */
export function dbDuplicateFinder(db: Db) {
  return async (c: Identity, exclude?: { kind: "prospect"; id: string }): Promise<DuplicateMatch[]> => {
    const { data, error } = await db.rpc("discovery_find_duplicates", {
      p_name: c.businessName,
      p_domain: c.website ?? null,
      p_instagram: c.instagram ?? null,
      p_abn: c.abn ?? null,
      p_email: c.email ?? null,
      p_person: c.personName ?? null,
    });
    if (error) throw new Error(`duplicate check failed: ${error.message}`);
    return ((data ?? []) as { kind: DuplicateMatch["kind"]; record_id: string; label: string | null; matched_on: string; strength: string }[])
      .filter((r) => !(exclude && r.kind === exclude.kind && r.record_id === exclude.id))
      .map((r) => ({
        kind: r.kind,
        recordId: r.record_id,
        label: r.label ?? "",
        matchedOn: (r.matched_on === "website_or_instagram" ? "website_domain" : r.matched_on) as DuplicateMatch["matchedOn"],
        strength: r.strength as DuplicateMatch["strength"],
      }));
  };
}

export async function startRun(db: Db, actor: string, cfg: RunConfig): Promise<string | null> {
  const { data, error } = await db
    .from("vendor_discovery_runs")
    .insert({ started_by: actor, dry_run: false, sources: cfg.sources, config: cfg, business_limit: cfg.businessLimit, spend_cap_cents: cfg.spendCapCents })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[discovery] run insert failed:", error?.message);
    return null;
  }
  await logDiscoveryEvent(db, { runId: data.id as string, actor, action: "run_started", note: `${cfg.sources.join(", ")}; limit ${cfg.businessLimit}` });
  return data.id as string;
}

export async function finishRun(db: Db, runId: string, actor: string, r: RunResult, saved: number) {
  await db
    .from("vendor_discovery_runs")
    .update({ finished_at: new Date().toISOString(), status: r.stopped, cost_cents: r.costCents, counts: { ...r.counts, saved, fetches: r.fetches, duration_ms: r.durationMs } })
    .eq("id", runId);
  await logDiscoveryEvent(db, { runId, actor, action: r.stopped === "finished" ? "run_finished" : "run_stopped", note: `${saved} saved, ${r.fetches} pages, ${r.costCents.toFixed(2)}c` });
}

/** Insert, or refresh an unreviewed preview for the same prospect. Unique-index clashes are duplicates, not errors. */
export async function savePreview(db: Db, runId: string, actor: string, p: ResearchPreview): Promise<{ id: string | null; outcome: "created" | "refreshed" | "duplicate" | "failed" }> {
  const row = {
    run_id: runId,
    prospect_id: p.prospectId,
    source: p.source,
    business_name: p.businessName,
    trading_name: p.tradingName,
    person_name: p.personName,
    website: p.website,
    instagram: p.instagram,
    abn: p.abn,
    category: p.category,
    data: p.data,
    evidence: p.evidence,
    confidence: p.confidence,
    missing_fields: p.missingFields,
    needs_confirmation: p.needsConfirmation,
    service_area: p.serviceArea.verdict,
    service_area_note: p.serviceArea.note.slice(0, 300),
    activity: p.activity.verdict,
    activity_seen_at: p.activity.lastSeen,
    duplicate_matches: p.duplicates,
    consent_status: p.consent.status === "documented" ? "none" : p.consent.status,
    status: p.skipReason && /Already on Evntly/.test(p.skipReason) ? "duplicate" : "needs_review",
    review_note: p.skipReason?.slice(0, 500) ?? null,
    queue_id: p.queueId,
    proposed_permission: p.proposedPermission?.slice(0, 1000) ?? null,
    proposed_permission_source: p.proposedPermission ? "Recovery pack (class A1): explicit yes to us setting it up" : null,
    owner_email: p.ownerEmail,
    owner_email_source: p.ownerEmailSource,
    business_email: p.businessEmail,
    business_email_evidence_url: p.businessEmail ? p.businessEmailEvidenceUrl : null,
    created_by: actor,
  };
  if (p.prospectId) {
    const { data: existing } = await db
      .from("vendor_research_previews")
      .select("id")
      .eq("prospect_id", p.prospectId)
      .eq("status", "needs_review")
      .maybeSingle();
    if (existing) {
      const { error } = await db.from("vendor_research_previews").update({ ...row, created_by: undefined }).eq("id", existing.id);
      if (!error) await logDiscoveryEvent(db, { runId, previewId: existing.id as string, actor, action: "preview_refreshed" });
      return { id: existing.id as string, outcome: error ? "failed" : "refreshed" };
    }
  }
  const { data, error } = await db.from("vendor_research_previews").insert(row).select("id").single();
  if (error) {
    if (error.code === "23505") return { id: null, outcome: "duplicate" };
    console.error("[discovery] preview insert failed:", error.message);
    return { id: null, outcome: "failed" };
  }
  await logDiscoveryEvent(db, { runId, previewId: data.id as string, actor, action: "preview_created", note: p.skipReason });
  return { id: data.id as string, outcome: "created" };
}

/**
 * Write the recovery queue (only after the dry run and Sai's go-ahead).
 * Upserts on dedupe_key, so re-importing an updated pack updates rows in
 * place; a row already moved past "open" keeps its status.
 */
export async function saveQueueRows(db: Db, actor: string, rows: QueueRow[], sourceFile: string): Promise<{ written: number; failed: string[] }> {
  const failed: string[] = [];
  const { data: existing } = await db.from("vendor_recovery_queue").select("dedupe_key, status").in("dedupe_key", rows.map((r) => r.dedupe_key));
  const progressed = new Map((existing ?? []).filter((e) => !["open", "held"].includes(e.status as string)).map((e) => [e.dedupe_key as string, e.status as string]));
  // A pack without research columns sends no `research` key, so it still
  // imports where the research migration isn't applied yet.
  const payload = rows.map(({ research, ...r }) => ({
    ...r,
    ...(research ? { research } : {}),
    status: progressed.get(r.dedupe_key) ?? r.status,
    source_file: sourceFile.slice(0, 200),
    imported_by: actor,
  }));
  const { data, error } = await db.from("vendor_recovery_queue").upsert(payload, { onConflict: "dedupe_key" }).select("id");
  if (error) {
    console.error("[discovery] queue import failed:", error.message);
    failed.push(error.message);
    return { written: 0, failed };
  }
  await logDiscoveryEvent(db, { actor, action: "queue_imported", note: `${data?.length ?? 0} rows from ${sourceFile}` });
  return { written: data?.length ?? 0, failed };
}
