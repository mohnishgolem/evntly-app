"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/data/user";
import { hashInviteToken } from "@/lib/founding/tokens";
import { adminCreateAssistedDraft } from "@/lib/actions/admin-vendor-drafts";
import { parseDraft } from "@/lib/vendor-journey/draft";
import { runConfigFor } from "@/lib/acquisition/discovery/config";
import { PoliteFetcher } from "@/lib/acquisition/discovery/fetcher";
import { abnAdapterFromEnv } from "@/lib/acquisition/discovery/sources";
import { llmWriterFromEnv } from "@/lib/acquisition/discovery/writer";
import { dbDuplicateFinder, discoveryDb, logDiscoveryEvent, previewsCreatedToday } from "@/lib/acquisition/discovery/store";
import type { SourceId } from "@/lib/acquisition/discovery/types";
import type { queueSummary } from "@/lib/acquisition/discovery/recovery";
import { collectCandidates, confirmAndPrepare, importQueue, runAndSave, type PreparedLink, type RunMode } from "@/lib/acquisition/discovery/workflow";

// Admin → Vendor Acquisition. Research and preparation are automated;
// communication, consent, ownership and publishing stay with a person:
//   * nothing here sends a message (invitations are copied by hand);
//   * a preview becomes a claimable draft ONLY through #109's
//     adminCreateAssistedDraft, and only with the owner's permission
//     recorded (who, how, when). The database refuses it otherwise;
//   * a claimed draft still needs ownership proof and admin approval
//     before anything is public (20261201090000).
// Admins with MFA only; every change is written to vendor_discovery_events.

const PATH = "/admin/vendor-acquisition";
export type DiscoveryState = { error?: string; success?: boolean; message?: string; details?: string[]; link?: string } | null;

async function requireAdmin() {
  const { session, admin, mfa } = await getAdminSession();
  return admin && mfa === "ok" ? session : null;
}


/** Discover (CSV) or enrich existing prospects. Saves previews unless "check only". */
export async function runDiscoveryAction(_prev: DiscoveryState, formData: FormData): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };

  const rawMode = formData.get("mode");
  const mode: RunMode = rawMode === "csv" || rawMode === "queue" || rawMode === "auto" ? rawMode : "prospects";
  const dryRun = formData.get("dryRun") === "on";
  const limit = Math.max(1, Math.min(100, Number(formData.get("limit") ?? 10) || 10));
  const usedToday = await previewsCreatedToday(db);
  const primary: SourceId[] =
    mode === "csv" ? ["csv_import"] : mode === "queue" ? ["recovery_queue"] : mode === "auto" ? ["osm", "directory"] : ["existing_prospects"];
  const cfg = runConfigFor({ dryRun, sources: [...primary, "website", "abn_lookup"], limit, usedToday });
  if (cfg.dailyRemaining <= 0) return { error: "Today's discovery limit is used up. Try again tomorrow." };

  const fetcher = new PoliteFetcher();
  const file = formData.get("file");
  const csvText = mode === "csv" ? (file instanceof File && file.size > 0 ? await file.text() : (formData.get("csv")?.toString() ?? "")) : undefined;
  const { candidates, notes, error } = await collectCandidates(db, mode, { csvText, categories: formData.getAll("category").map(String), fetcher });
  if (error) return { error, details: notes };
  if (!candidates.length) return { error: "Nothing new to research.", details: notes };

  const run = await runAndSave(db, session.user.id, candidates, cfg, {
    fetcher,
    findDuplicates: dbDuplicateFinder(db),
    abn: abnAdapterFromEnv(),
    llmWriter: cfg.spendCapCents > 0 ? await llmWriterFromEnv() : null,
  });
  if (run.error) return { error: run.error };
  if (dryRun) {
    return {
      success: true,
      message: `Checked ${run.result.previews.length} businesses in ${Math.round(run.result.durationMs / 1000)} s. Nothing was saved.`,
      details: [
        ...run.result.previews.map((p) => `${p.businessName}: ${p.skipReason ?? `ready for review (confidence ${Math.round(p.confidence * 100)}%)`}`),
        ...notes,
      ],
    };
  }
  revalidatePath(PATH);
  return {
    success: true,
    message: `Prepared ${run.result.previews.length} research previews. Nobody was contacted and nothing is public.`,
    details: [...Object.entries(run.outcomes).map(([k, v]) => `${k}: ${v}`), ...notes],
  };
}

const uuid = z.uuid();

export async function updatePreviewAction(id: string, draft: unknown): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!uuid.safeParse(id).success) return { error: "Preview not found." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  const data = parseDraft(draft);
  const { data: rows, error } = await db
    .from("vendor_research_previews")
    .update({ data, business_name: data.businessName || undefined, reviewed_by: session.user.id, reviewed_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["needs_review", "approved"])
    .select("id");
  if (error || !rows?.length) return { error: "Only previews that haven't been promoted can be edited." };
  await logDiscoveryEvent(db, { previewId: id, actor: session.user.id, action: "preview_edited" });
  revalidatePath(PATH);
  return { success: true };
}

const reviewSchema = z.object({
  id: z.uuid(),
  decision: z.enum(["approved", "rejected", "duplicate"]),
  note: z.string().trim().max(500).optional(),
});

export async function reviewPreviewAction(input: { id: string; decision: string; note?: string }): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the form." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  const { data, error } = await db
    .from("vendor_research_previews")
    .update({ status: parsed.data.decision, review_note: parsed.data.note || null, reviewed_by: session.user.id, reviewed_at: new Date().toISOString() })
    .eq("id", parsed.data.id)
    .in("status", ["needs_review", "approved", "duplicate"])
    .select("id");
  if (error || !data?.length) return { error: error?.code === "23505" ? "Another live preview already has this business's name, website, Instagram or ABN." : "This preview can't be changed now." };
  await logDiscoveryEvent(db, {
    previewId: parsed.data.id,
    actor: session.user.id,
    action: parsed.data.decision === "duplicate" ? "marked_duplicate" : parsed.data.decision,
    note: parsed.data.note,
  });
  revalidatePath(PATH);
  return { success: true };
}

/**
 * Bulk approve: only previews that pass every automatic check (Sydney,
 * active or unknown, no identity/name duplicate, not do-not-contact,
 * confidence ≥ 60%, a category). Approval is still not permission.
 */
export async function bulkApproveAction(ids: string[]): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const valid = ids.filter((id) => uuid.safeParse(id).success).slice(0, 50);
  if (!valid.length) return { error: "Select at least one preview." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  const { data: rows } = await db
    .from("vendor_research_previews")
    .select("id, service_area, activity, confidence, category, consent_status, duplicate_matches")
    .in("id", valid)
    .eq("status", "needs_review");
  const eligible = (rows ?? []).filter(
    (r) =>
      r.service_area === "sydney" &&
      r.activity !== "stale" &&
      Number(r.confidence) >= 0.6 &&
      !!r.category &&
      r.consent_status !== "do_not_contact" &&
      !((r.duplicate_matches as { strength: string }[]) ?? []).some((m) => m.strength === "identity" || m.strength === "name"),
  );
  for (const r of eligible) {
    await db.from("vendor_research_previews").update({ status: "approved", reviewed_by: session.user.id, reviewed_at: new Date().toISOString() }).eq("id", r.id).eq("status", "needs_review");
    await logDiscoveryEvent(db, { previewId: r.id as string, actor: session.user.id, action: "approved", note: "bulk review" });
  }
  revalidatePath(PATH);
  return { success: true, message: `Approved ${eligible.length} of ${valid.length}. The rest need a closer look.` };
}

const permissionSchema = z.object({
  id: z.uuid(),
  evidence: z
    .string()
    .trim()
    .min(10, "Say who said yes, how and when (e.g. 'IG DM from @studio, 29 Nov: yes, happy for you to set it up').")
    .max(1000),
  date: z.iso.date("Pick the date they said yes."),
  confirm: z.literal(true, { error: "Confirm the owner said yes to us preparing a draft. A published email or profile isn't permission." }),
});

export async function recordPermissionAction(input: { id: string; evidence: string; date: string; confirm: boolean }): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = permissionSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  if (new Date(parsed.data.date).getTime() > Date.now() + 86_400_000) return { error: "The date can't be in the future." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  const { data, error } = await db
    .from("vendor_research_previews")
    .update({ consent_status: "documented", permission_evidence: parsed.data.evidence, permission_at: parsed.data.date })
    .eq("id", parsed.data.id)
    .neq("consent_status", "do_not_contact")
    .in("status", ["needs_review", "approved"])
    .select("id, consent_status");
  // The database turns it back to do-not-contact if the prospect is DNC.
  if (error || !data?.length || data[0].consent_status !== "documented") return { error: "Permission can't be recorded for this business (do-not-contact, or already promoted)." };
  await logDiscoveryEvent(db, { previewId: parsed.data.id, actor: session.user.id, action: "permission_recorded", note: parsed.data.evidence });
  revalidatePath(PATH);
  return { success: true };
}

const promoteSchema = z.object({
  id: z.uuid(),
  ownerEmail: z.union([z.literal(""), z.email("That email doesn't look right.").max(254)]),
});

/**
 * Approved + documented permission → a claimable draft, through #109's
 * adminCreateAssistedDraft (same permission record, duplicate checks,
 * audit log and claim-link rules). The link is shown once.
 */
export async function promotePreviewAction(input: { id: string; ownerEmail: string }): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = promoteSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  const { data: p } = await db
    .from("vendor_research_previews")
    .select("id, prospect_id, data, status, consent_status, permission_evidence, permission_at, business_email, business_email_evidence_url")
    .eq("id", parsed.data.id)
    .maybeSingle();
  if (!p) return { error: "Preview not found." };
  if (p.status !== "approved") return { error: "Approve the preview first." };
  if (p.consent_status !== "documented" || !p.permission_evidence || !p.permission_at) {
    return { error: "Record the owner's permission first. A published email or profile isn't permission." };
  }

  const created = await adminCreateAssistedDraft({
    draft: p.data,
    email: parsed.data.ownerEmail,
    // The form only asks for an email the owner gave us themselves.
    emailSource: parsed.data.ownerEmail ? "owner_provided" : undefined,
    // Verification only (20261205 decides whether it's trusted); never for contact.
    businessEmail: (p.business_email as string | null) ?? "",
    businessEmailEvidenceUrl: (p.business_email_evidence_url as string | null) ?? "",
    prospectId: (p.prospect_id as string | null) ?? "",
    permissionNote: p.permission_evidence as string,
    permissionDate: p.permission_at as string,
    confirmPermission: true,
  });
  if (!created?.success || !created.link) return { error: created?.error ?? "Couldn't prepare the draft." };

  const token = created.link.split("/").pop() ?? "";
  const { data: draft } = await db.from("vendor_listing_drafts").select("id").eq("token_hash", hashInviteToken(token)).maybeSingle();
  const { error } = await db
    .from("vendor_research_previews")
    .update({ status: "promoted", promoted_at: new Date().toISOString(), promoted_draft_id: draft?.id ?? null })
    .eq("id", parsed.data.id)
    .eq("status", "approved");
  if (error) console.error("[discovery] promote bookkeeping failed:", error.message);
  await logDiscoveryEvent(db, { previewId: parsed.data.id, actor: session.user.id, action: "promoted", note: draft?.id ? `draft ${draft.id}` : null });
  revalidatePath(PATH);
  revalidatePath("/admin/vendor-drafts");
  return { success: true, link: created.link };
}

/** Tracking only: the admin copied an invitation to send themselves. */
export async function invitationCopiedAction(id: string, stage: string): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!uuid.safeParse(id).success) return { error: "Preview not found." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  await logDiscoveryEvent(db, { previewId: id, actor: session.user.id, action: "invitation_copied", note: stage.slice(0, 40) });
  return { success: true };
}

export type QueueImportState = (NonNullable<DiscoveryState> & { summary?: ReturnType<typeof queueSummary> }) | null;

/**
 * Recovery pack → vendor_recovery_queue. "Check only" (the default) parses,
 * deduplicates and counts, and writes nothing; "Import" writes, upserting on
 * the dedupe key, and is audit-logged. Nobody is contacted.
 */
export async function importRecoveryQueueAction(_prev: QueueImportState, formData: FormData): Promise<QueueImportState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const file = formData.get("file");
  const text = file instanceof File && file.size > 0 ? await file.text() : (formData.get("csv")?.toString() ?? "");
  if (!text.trim()) return { error: "Choose the recovery pack CSV." };
  if (text.length > 1_000_000) return { error: "That file is too large (1 MB max)." };
  const commit = formData.get("mode") === "import";
  const fileName = file instanceof File && file.name ? file.name : "pasted CSV";
  const r = await importQueue(commit ? discoveryDb() : null, session.user.id, text, commit, fileName);
  if (!r.rows.length) return { error: r.errors[0] ?? "No rows." };
  const details = [
    `By permission: ${Object.entries(r.summary.byClass).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    `By kind: ${Object.entries(r.summary.byKind).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")}`,
    `By status: ${Object.entries(r.summary.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    ...r.duplicates.map((d) => `Merged duplicate: ${d}`),
    ...r.errors.slice(0, 10),
  ];
  if (!commit) return { success: true, summary: r.summary, message: `Checked ${r.rows.length} rows. Nothing was written.`, details };
  if (r.failed.length) return { error: `Import failed: ${r.failed[0]}` };
  revalidatePath(PATH);
  return { success: true, summary: r.summary, message: `Imported ${r.written} queue rows. Nobody was contacted.`, details };
}

export type { PreparedLink };

/**
 * One action for previews whose permission evidence the engine found (A1:
 * an explicit yes to us setting it up). The admin confirms that evidence
 * once, for the selected businesses; then each is approved, its permission
 * recorded, and a claim link prepared through #109's adminCreateAssistedDraft
 * (prepare_assisted_draft). Returns every link with its personalised
 * messages, for the admin to send by hand.
 */
export async function confirmAndPrepareLinksAction(input: { ids: string[]; confirm: boolean }): Promise<DiscoveryState & { prepared?: PreparedLink[] }> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (input.confirm !== true) return { error: "Confirm you've checked each quoted yes: the owner agreed to us preparing a draft." };
  const ids = input.ids.filter((id) => uuid.safeParse(id).success).slice(0, 25);
  if (!ids.length) return { error: "Select at least one business." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  const prepared = await confirmAndPrepare(db, session.user.id, ids, adminCreateAssistedDraft);
  revalidatePath(PATH);
  revalidatePath("/admin/vendor-drafts");
  const ok = prepared.filter((p) => p.link).length;
  return { success: ok > 0, message: `${ok} claim link${ok === 1 ? "" : "s"} ready. Nothing was sent.`, prepared };
}

const STOP_STAGES = ["no_reply", "declined", "not_opened", "opened_not_claimed", "claimed_not_verified", "verified_not_complete", "complete_not_submitted", "submitted_not_approved", "live"] as const;
const outcomeSchema = z.object({
  id: z.uuid(),
  pilot: z.union([z.literal(""), z.string().regex(/^[a-z0-9-]{1,40}$/)]),
  messageSentAt: z.union([z.literal(""), z.iso.datetime()]),
  followUpSentAt: z.union([z.literal(""), z.iso.datetime()]),
  stopStage: z.union([z.literal(""), z.enum(STOP_STAGES)]),
  stopReason: z.string().trim().max(500),
  saiMinutes: z.union([z.literal(""), z.coerce.number().int().min(0).max(600)]),
});

/**
 * Pilot tracking for one queue row, typed by the admin after they act:
 * when the message and the one follow-up went (the database refuses a
 * follow-up sooner than 7 days), where the person stopped and their answer
 * to "what stopped you?", and the admin's own minutes. Sends nothing.
 */
export async function recordQueueOutcomeAction(input: {
  id: string;
  pilot: string;
  messageSentAt: string;
  followUpSentAt: string;
  stopStage: string;
  stopReason: string;
  saiMinutes: string;
}): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = outcomeSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  // The browser converts its local (Sydney) time to an ISO instant before sending.
  const at = (v: string) => (v ? new Date(v).toISOString() : null);
  const { error } = await db
    .from("vendor_recovery_queue")
    .update({
      pilot: d.pilot || null,
      message_sent_at: at(d.messageSentAt),
      follow_up_sent_at: at(d.followUpSentAt),
      stop_stage: d.stopStage || null,
      stop_reason: d.stopReason || null,
      stop_asked_at: d.stopReason ? new Date().toISOString() : null,
      sai_minutes_spent: d.saiMinutes === "" ? null : d.saiMinutes,
      status: d.stopStage === "live" ? "done" : undefined,
    })
    .eq("id", d.id);
  if (error) return { error: /one_follow_up/.test(error.message) ? "One follow-up only, at least 7 days after the first message." : "Couldn't save." };
  await logDiscoveryEvent(db, { queueId: d.id, actor: session.user.id, action: "queue_updated", note: [d.stopStage, d.stopReason].filter(Boolean).join(": ") || "tracking" });
  revalidatePath(PATH);
  return { success: true, message: "Saved." };
}
