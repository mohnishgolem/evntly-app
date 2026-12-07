import { z } from "zod";

// Admin → Outreach Approvals: one decision per draft. Drafts come from the
// agents through agent_queue_draft() (migration 20261214090000) and wait as
// "awaiting". Approving never sends anything: the attended 10am session sends
// approved text by hand and records it with agent_queue_mark_sent(). Pure
// functions, no I/O.

export type ApprovalRow = {
  id: string;
  kind: string;
  business_name: string;
  category: string | null;
  channel: string | null;
  messages: string[];
  why: string | null;
  gate: "PASS" | "WARN" | "FAIL" | "HELD" | null;
  gate_reasons: string | null;
  approval: "awaiting" | "approved" | "edited_approved" | "rejected";
  approved_messages: string[] | null;
  reject_reason: string | null;
  status: string;
  priority: number;
  drafted_by: string | null;
  message_sent_at: string | null;
  sent_channel: string | null;
  created_at: string;
};

// Closest to a live listing first: people who wrote to us, then claim links
// waiting, then group commenters, then the rest.
const KIND_ORDER: Record<string, number> = {
  reply: 0,
  claim_nudge: 1,
  group_follow_up: 2,
  incomplete_listing: 3,
  interested_prospect: 4,
  account_no_listing: 5,
};

export const KIND_LABEL: Record<string, string> = {
  reply: "Reply",
  claim_nudge: "Claim-link nudge",
  group_follow_up: "Group follow-up",
  incomplete_listing: "Listing to finish",
  interested_prospect: "Interested",
  account_no_listing: "Account, no listing",
};

const byPriority = (a: ApprovalRow, b: ApprovalRow) =>
  (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.priority - b.priority || a.created_at.localeCompare(b.created_at);

/** Split the queue into what Sai decides today. FAIL/HELD and do-not-contact rows are read alone, never mixed in. */
export function arrangeQueue(rows: ApprovalRow[]) {
  const awaiting = rows.filter((r) => r.approval === "awaiting");
  const readAlone = awaiting.filter((r) => r.gate === "FAIL" || r.gate === "HELD" || r.status === "held").sort(byPriority);
  const review = awaiting.filter((r) => !readAlone.includes(r)).sort(byPriority);
  const approvedUnsent = rows.filter((r) => (r.approval === "approved" || r.approval === "edited_approved") && !r.message_sent_at).sort(byPriority);
  const toSend = new Map<string, ApprovalRow[]>();
  for (const r of approvedUnsent) {
    const k = r.channel ?? "unknown";
    toSend.set(k, [...(toSend.get(k) ?? []), r]);
  }
  const decided = rows
    .filter((r) => r.approval === "rejected" || !!r.message_sent_at)
    .sort((a, b) => (b.message_sent_at ?? b.created_at).localeCompare(a.message_sent_at ?? a.created_at));
  return { review, readAlone, toSend, decided };
}

const message = z.string().transform((s) => s.trim()).pipe(z.string().min(1, "A message can't be empty.").max(1000, "Keep each message under 1,000 characters."));

export const decisionSchema = z.discriminatedUnion("decision", [
  z.object({ id: z.string().uuid(), decision: z.literal("approve") }),
  z.object({ id: z.string().uuid(), decision: z.literal("edit"), messages: z.array(message).min(1).max(4) }),
  z.object({ id: z.string().uuid(), decision: z.literal("reject"), reason: z.string().trim().min(3, "Say why in a few words.").max(300) }),
]);
export type Decision = z.infer<typeof decisionSchema>;

/** Split the edit box into messages: a blank line starts the next one. */
export function splitMessages(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((m) => m.trim())
    .filter(Boolean);
}

/** The row change for a decision. Edited text loses its gate result: the session re-checks it before sending. */
export function decisionPatch(d: Decision, row: Pick<ApprovalRow, "messages" | "gate">, actor: string, now = new Date()) {
  const at = now.toISOString();
  if (d.decision === "approve") {
    if (row.gate === "FAIL" || row.gate === "HELD") return { error: `The pre-send check said ${row.gate}. Edit the text to approve it.` } as const;
    return { patch: { approval: "approved", approved_by: actor, approved_at: at, approved_messages: row.messages } } as const;
  }
  if (d.decision === "edit") {
    return {
      patch: {
        approval: "edited_approved",
        approved_by: actor,
        approved_at: at,
        approved_messages: d.messages,
        gate: null,
        gate_reasons: "Edited in Admin: the pre-send check runs again before sending.",
      },
    } as const;
  }
  return { patch: { approval: "rejected", reject_reason: d.reason } } as const;
}

/** Plain words for a database refusal. */
export function decisionError(message: string): string {
  if (/approval_blocked: held/.test(message)) return "This person is on do-not-contact. It can't be approved.";
  if (/approval_blocked/.test(message)) return "The pre-send check failed for this text. Edit it to approve.";
  if (/approval_incomplete/.test(message)) return "Missing details for this decision.";
  return "Couldn't save the decision.";
}
