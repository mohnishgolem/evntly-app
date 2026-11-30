"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/data/user";
import { hashInviteToken } from "@/lib/founding/tokens";
import { adminCreateAssistedDraft } from "@/lib/actions/admin-vendor-drafts";
import { parseDraft } from "@/lib/vendor-journey/draft";
import { runConfigFor } from "@/lib/acquisition/discovery/config";
import { runDiscovery } from "@/lib/acquisition/discovery/engine";
import { PoliteFetcher } from "@/lib/acquisition/discovery/fetcher";
import { abnAdapterFromEnv, candidateFromProspect, candidatesFromCsv, type ProspectRow } from "@/lib/acquisition/discovery/sources";
import { llmWriterFromEnv } from "@/lib/acquisition/discovery/writer";
import { dbDuplicateFinder, discoveryDb, finishRun, logDiscoveryEvent, previewsCreatedToday, savePreview, startRun } from "@/lib/acquisition/discovery/store";
import type { SourceId } from "@/lib/acquisition/discovery/types";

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

const PROSPECT_COLS = "id, business_name, category, suburb, website, email, instagram, phone, source_url, notes, stage, consent_basis, consent_note, do_not_contact, replied_at";

/** Discover (CSV) or enrich existing prospects. Saves previews unless "check only". */
export async function runDiscoveryAction(_prev: DiscoveryState, formData: FormData): Promise<DiscoveryState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };

  const mode = formData.get("mode") === "csv" ? "csv" : "prospects";
  const dryRun = formData.get("dryRun") === "on";
  const limit = Math.max(1, Math.min(100, Number(formData.get("limit") ?? 10) || 10));
  const usedToday = await previewsCreatedToday(db);
  const sources: SourceId[] = [mode === "csv" ? "csv_import" : "existing_prospects", "website", "abn_lookup"];
  const cfg = runConfigFor({ dryRun, sources, limit, usedToday });
  if (cfg.dailyRemaining <= 0) return { error: "Today's discovery limit is used up. Try again tomorrow." };

  let candidates;
  const notes: string[] = [];
  if (mode === "csv") {
    const file = formData.get("file");
    const text = file instanceof File && file.size > 0 ? await file.text() : (formData.get("csv")?.toString() ?? "");
    if (!text.trim()) return { error: "Choose a CSV file or paste the rows." };
    if (text.length > 500_000) return { error: "That file is too large (500 KB max)." };
    const parsed = candidatesFromCsv(text, 100);
    candidates = parsed.candidates;
    notes.push(...parsed.errors.slice(0, 10));
  } else {
    // Prospects without a live preview yet, most promising stages first.
    const { data: covered } = await db.from("vendor_research_previews").select("prospect_id").not("prospect_id", "is", null).not("status", "in", "(rejected,duplicate)");
    const skip = new Set((covered ?? []).map((r) => r.prospect_id as string));
    const { data, error } = await db
      .from("vendor_prospects")
      .select(PROSPECT_COLS)
      .eq("do_not_contact", false)
      .order("replied_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(300);
    if (error) return { error: "Couldn't read prospects." };
    candidates = ((data ?? []) as ProspectRow[]).filter((p) => !skip.has(p.id)).map(candidateFromProspect);
  }
  if (!candidates.length) return { error: "Nothing to research.", details: notes };

  const result = await runDiscovery(candidates, cfg, {
    fetcher: new PoliteFetcher(),
    findDuplicates: dbDuplicateFinder(db),
    abn: abnAdapterFromEnv(),
    llmWriter: cfg.spendCapCents > 0 ? await llmWriterFromEnv() : null,
  });

  if (dryRun) {
    return {
      success: true,
      message: `Checked ${result.previews.length} businesses in ${Math.round(result.durationMs / 1000)} s. Nothing was saved.`,
      details: [
        ...result.previews.map((p) => `${p.businessName}: ${p.skipReason ?? `ready for review (confidence ${Math.round(p.confidence * 100)}%)`}`),
        ...notes,
      ],
    };
  }

  const runId = await startRun(db, session.user.id, cfg);
  if (!runId) return { error: "Couldn't start the run (is migration 20261202090000 applied?)." };
  const outcomes: Record<string, number> = {};
  for (const p of result.previews) {
    const { outcome } = await savePreview(db, runId, session.user.id, p);
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  }
  await finishRun(db, runId, session.user.id, result, (outcomes.created ?? 0) + (outcomes.refreshed ?? 0));
  revalidatePath(PATH);
  return {
    success: true,
    message: `Prepared ${result.previews.length} research previews. Nobody was contacted and nothing is public.`,
    details: [...Object.entries(outcomes).map(([k, v]) => `${k}: ${v}`), ...notes],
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
    .select("id, prospect_id, data, status, consent_status, permission_evidence, permission_at")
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
