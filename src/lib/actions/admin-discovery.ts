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
import { dbDuplicateFinder, discoveryDb, finishRun, logDiscoveryEvent, previewsCreatedToday, savePreview, saveQueueRows, startRun } from "@/lib/acquisition/discovery/store";
import type { Candidate, SourceId } from "@/lib/acquisition/discovery/types";
import { PRIORITY_CATEGORIES } from "@/lib/acquisition/discovery/classify";
import { directoryCandidates, directorySeedsFromEnv, osmCandidates } from "@/lib/acquisition/discovery/free-sources";
import { websiteDomain } from "@/lib/acquisition/discovery/normalize";
import { candidateFromQueue, parseRecoveryPack, queueSummary, type QueueRow } from "@/lib/acquisition/discovery/recovery";
import { invitationDraft } from "@/lib/acquisition/discovery/invitation";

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

  const rawMode = formData.get("mode");
  const mode = rawMode === "csv" || rawMode === "queue" || rawMode === "auto" ? rawMode : "prospects";
  const dryRun = formData.get("dryRun") === "on";
  const limit = Math.max(1, Math.min(100, Number(formData.get("limit") ?? 10) || 10));
  const usedToday = await previewsCreatedToday(db);
  const primary: SourceId[] =
    mode === "csv" ? ["csv_import"] : mode === "queue" ? ["recovery_queue"] : mode === "auto" ? ["osm", "directory"] : ["existing_prospects"];
  const cfg = runConfigFor({ dryRun, sources: [...primary, "website", "abn_lookup"], limit, usedToday });
  if (cfg.dailyRemaining <= 0) return { error: "Today's discovery limit is used up. Try again tomorrow." };

  const fetcher = new PoliteFetcher();
  let candidates: Candidate[] = [];
  const notes: string[] = [];
  // Businesses that already have a live preview aren't researched again.
  const { data: covered } = await db.from("vendor_research_previews").select("prospect_id, website_domain").not("status", "in", "(rejected,duplicate)");
  const skipProspects = new Set((covered ?? []).map((r) => r.prospect_id as string | null).filter(Boolean));
  const skipDomains = new Set((covered ?? []).map((r) => r.website_domain as string | null).filter(Boolean));

  if (mode === "csv") {
    const file = formData.get("file");
    const text = file instanceof File && file.size > 0 ? await file.text() : (formData.get("csv")?.toString() ?? "");
    if (!text.trim()) return { error: "Choose a CSV file or paste the rows." };
    if (text.length > 500_000) return { error: "That file is too large (500 KB max)." };
    const parsed = candidatesFromCsv(text, 100);
    candidates = parsed.candidates;
    notes.push(...parsed.errors.slice(0, 10));
  } else if (mode === "auto") {
    // Free sources, most-needed categories first.
    const wanted = formData.getAll("category").map(String).filter((c) => PRIORITY_CATEGORIES.includes(c as never));
    const categories = wanted.length ? wanted : ["celebrant", "florist", "makeup_artist", "cakes_desserts", "event_planner", "decorator", "venue"];
    const osm = await osmCandidates(fetcher, categories);
    const dir = await directoryCandidates(fetcher, directorySeedsFromEnv());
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
    if (error) return { error: "Couldn't read the recovery queue (is it imported?)." };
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
    // Prospects without a live preview yet, most recent replies first.
    const { data, error } = await db
      .from("vendor_prospects")
      .select(PROSPECT_COLS)
      .eq("do_not_contact", false)
      .order("replied_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(300);
    if (error) return { error: "Couldn't read prospects." };
    candidates = ((data ?? []) as ProspectRow[]).filter((p) => !skipProspects.has(p.id)).map(candidateFromProspect);
  }
  candidates = candidates.filter((c) => {
    const d = c.website ? websiteDomain(c.website) : null;
    return !d || !skipDomains.has(d);
  });
  if (!candidates.length) return { error: "Nothing new to research.", details: notes };

  const result = await runDiscovery(candidates, cfg, {
    fetcher,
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
  if (!runId) return { error: "Couldn't start the run (is migration 20261204090000 applied?)." };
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
  const { rows, errors, duplicates } = parseRecoveryPack(text);
  if (!rows.length) return { error: errors[0] ?? "No rows." };
  const summary = queueSummary(rows);
  const details = [
    `By permission: ${Object.entries(summary.byClass).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    `By kind: ${Object.entries(summary.byKind).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")}`,
    `By status: ${Object.entries(summary.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    ...duplicates.map((d) => `Merged duplicate: ${d}`),
    ...errors.slice(0, 10),
  ];
  if (formData.get("mode") !== "import") {
    return { success: true, summary, message: `Checked ${rows.length} rows. Nothing was written.`, details };
  }
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };
  const fileName = file instanceof File && file.name ? file.name : "pasted CSV";
  const { written, failed } = await saveQueueRows(db, session.user.id, rows, fileName);
  if (failed.length) return { error: `Import failed: ${failed[0]}` };
  revalidatePath(PATH);
  return { success: true, summary, message: `Imported ${written} queue rows. Nobody was contacted.`, details };
}

export type PreparedLink = { previewId: string; business: string; link?: string; messages: string[]; error?: string };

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
  const { data: rows } = await db
    .from("vendor_research_previews")
    .select("id, business_name, prospect_id, queue_id, data, evidence, category, status, consent_status, proposed_permission, permission_evidence, permission_at, owner_email, owner_email_source, service_area, business_email, business_email_evidence_url")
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
    if (r.consent_status === "do_not_contact") { fail("Do not contact."); continue; }
    if (r.status !== "needs_review" && r.status !== "approved") { fail(`Status is ${r.status}.`); continue; }
    const evidence = (r.permission_evidence as string | null) ?? (r.proposed_permission as string | null);
    if (!evidence) { fail("No permission evidence. Record the owner's yes first."); continue; }
    if (r.service_area === "outside") { fail("Outside Greater Sydney: check before preparing."); continue; }

    // 1. Record the confirmed permission and approve the preview.
    const note = `${evidence}`.slice(0, 900) + ` (confirmed by an admin ${today})`;
    const { error: upErr } = await db
      .from("vendor_research_previews")
      .update({
        consent_status: "documented",
        permission_evidence: (r.permission_evidence as string | null) ?? note,
        permission_at: (r.permission_at as string | null) ?? today,
        status: "approved",
        reviewed_by: session.user.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", r.id as string)
      .neq("consent_status", "do_not_contact");
    if (upErr) { fail("Couldn't record the permission."); continue; }
    await logDiscoveryEvent(db, { previewId: r.id as string, actor: session.user.id, action: "permission_recorded", note });

    // 2. The claimable draft, through #109.
    const created = await adminCreateAssistedDraft({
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
    if (!created?.success || !created.link) { fail(created?.error ?? "Couldn't prepare the draft."); continue; }
    const token = created.link.split("/").pop() ?? "";
    const { data: draft } = await db.from("vendor_listing_drafts").select("id").eq("token_hash", hashInviteToken(token)).maybeSingle();
    await db
      .from("vendor_research_previews")
      .update({ status: "promoted", promoted_at: new Date().toISOString(), promoted_draft_id: draft?.id ?? null })
      .eq("id", r.id as string)
      .eq("status", "approved");
    if (r.queue_id) await db.from("vendor_recovery_queue").update({ status: "link_ready" }).eq("id", r.queue_id as string).eq("status", "open");
    await logDiscoveryEvent(db, { previewId: r.id as string, queueId: (r.queue_id as string | null) ?? null, actor: session.user.id, action: "bulk_promoted", note: draft?.id ? `draft ${draft.id}` : null });

    // 3. The messages: Sai's drafted ones from the pack when there are any,
    // else the trust-first claim-link messages.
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
    prepared.push({ previewId: r.id as string, business, link: created.link, messages });
  }
  revalidatePath(PATH);
  revalidatePath("/admin/vendor-drafts");
  const ok = prepared.filter((p) => p.link).length;
  return { success: ok > 0, message: `${ok} claim link${ok === 1 ? "" : "s"} ready. Nothing was sent.`, prepared };
}
