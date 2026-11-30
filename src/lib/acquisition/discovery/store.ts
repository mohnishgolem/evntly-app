import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import type { RunConfig, RunResult } from "./engine";
import type { Identity } from "./match";
import type { DuplicateMatch, ResearchPreview } from "./types";

// Saving runs and previews (migration 20261202090000). Service role only:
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

export async function logDiscoveryEvent(db: Db, e: { runId?: string | null; previewId?: string | null; actor: string; action: string; note?: string | null }) {
  const { error } = await db.from("vendor_discovery_events").insert({
    run_id: e.runId ?? null,
    preview_id: e.previewId ?? null,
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
