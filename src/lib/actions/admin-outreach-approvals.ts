"use server";

import { revalidatePath } from "next/cache";
import { getAdminSession } from "@/lib/data/user";
import { discoveryDb, logDiscoveryEvent } from "@/lib/acquisition/discovery/store";
import { decisionError, decisionPatch, decisionSchema, type ApprovalRow } from "@/lib/acquisition/approvals";

// Admin → Outreach Approvals. Records Sai's decision on one draft. Sends
// nothing: approved text is sent by hand in the attended 10am session. The
// database refuses approving a FAIL/HELD or do-not-contact draft (20261214090000).
// Admins with MFA only; every decision goes to vendor_discovery_events.

const PATH = "/admin/outreach-approvals";
export type ApprovalState = { error?: string; success?: boolean; message?: string } | null;

export async function decideOutreachDraftAction(input: unknown): Promise<ApprovalState> {
  const { session, admin, mfa } = await getAdminSession();
  if (!admin || mfa !== "ok" || !session) return { error: "Not authorized." };
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  const db = discoveryDb();
  if (!db) return { error: "Not configured." };

  const { data: row } = await db.from("vendor_recovery_queue").select("id, messages, gate, approval").eq("id", d.id).maybeSingle();
  if (!row) return { error: "Draft not found." };
  if (row.approval !== "awaiting") return { error: "Already decided." };

  const result = decisionPatch(d, row as Pick<ApprovalRow, "messages" | "gate">, session.user.id);
  if ("error" in result) return { error: result.error };
  // Only an awaiting row changes, so two tabs can't decide twice.
  const { data: updated, error } = await db.from("vendor_recovery_queue").update(result.patch).eq("id", d.id).eq("approval", "awaiting").select("id");
  if (error) return { error: decisionError(error.message) };
  if (!updated?.length) return { error: "Already decided." };

  await logDiscoveryEvent(db, {
    queueId: d.id,
    actor: session.user.id,
    action: d.decision === "reject" ? "rejected" : "approved",
    note: d.decision === "edit" ? "outreach draft approved with edits" : d.decision === "reject" ? `outreach draft rejected: ${d.reason}` : "outreach draft approved",
  });
  revalidatePath(PATH);
  return { success: true, message: d.decision === "reject" ? "Rejected." : "Approved. It goes out in the 10am session." };
}
