import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/data/user";
import { AdminHeading, AdminMfaRequired } from "@/components/admin-mfa-required";
import { discoveryDb } from "@/lib/acquisition/discovery/store";
import { arrangeQueue, KIND_LABEL, type ApprovalRow } from "@/lib/acquisition/approvals";
import { ApprovalCard } from "@/components/acquisition/approval-card";

export const metadata: Metadata = { title: "Outreach approvals", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Drafts the agents queue with agent_queue_draft(). Sai decides each one here;
// nothing is sent from this page. Approved text goes out by hand in the
// attended 10am session, which records it with agent_queue_mark_sent().

const COLUMNS =
  "id, kind, business_name, category, channel, messages, why, gate, gate_reasons, approval, approved_messages, reject_reason, status, priority, drafted_by, message_sent_at, sent_channel, created_at";

async function load() {
  const db = discoveryDb();
  if (!db) return { error: "Not configured." } as const;
  const since = new Date(Date.now() - 14 * 864e5).toISOString();
  const { data, error } = await db
    .from("vendor_recovery_queue")
    .select(COLUMNS)
    .not("approval", "is", null)
    .or(`approval.eq.awaiting,and(approval.neq.rejected,message_sent_at.is.null),created_at.gte.${since}`)
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) return { error: error.message } as const;
  return { rows: (data ?? []) as unknown as ApprovalRow[] } as const;
}

export default async function OutreachApprovalsPage() {
  const { needsEnrol } = await requireAdminPage("/admin/outreach-approvals");
  if (needsEnrol) return <AdminMfaRequired />;
  const data = await load();
  const heading = (
    <AdminHeading
      title="Outreach approvals"
      description="Messages the agents drafted. Approve, edit or reject each one. Nothing is sent from here: approved messages go out by hand in the 10am session."
    />
  );
  if ("error" in data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        {heading}
        <p className="rounded-2xl bg-warning/15 p-4 text-sm">
          Couldn&apos;t load the queue. Is migration 20261214090000 applied? ({data.error})
        </p>
      </div>
    );
  }
  const { review, readAlone, toSend, decided } = arrangeQueue(data.rows);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      {heading}

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Waiting for you ({review.length})</h2>
        {review.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing waiting.</p>
        ) : (
          <div className="space-y-3">{review.map((r) => <ApprovalCard key={r.id} row={r} />)}</div>
        )}
      </section>

      {readAlone.length > 0 && (
        <section className="mb-10">
          <h2 className="mb-1 text-lg font-semibold">Read alone ({readAlone.length})</h2>
          <p className="mb-3 text-sm text-muted-foreground">The pre-send check failed or held these, or the person is on do-not-contact. Edit or reject.</p>
          <div className="space-y-3">{readAlone.map((r) => <ApprovalCard key={r.id} row={r} />)}</div>
        </section>
      )}

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Approved, not sent yet</h2>
        {toSend.size === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          [...toSend].map(([channel, rows]) => (
            <div key={channel} className="mb-4">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{channel}</p>
              <ul className="divide-y divide-border/60 rounded-2xl border border-border">
                {rows.map((r) => (
                  <li key={r.id} className="px-4 py-2.5 text-sm">
                    <span className="font-medium">{r.business_name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {KIND_LABEL[r.kind] ?? r.kind}
                      {r.approval === "edited_approved" && " · edited, re-check before sending"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      {decided.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Recently sent or rejected</h2>
          <ul className="divide-y divide-border/60 rounded-2xl border border-border text-sm">
            {decided.slice(0, 30).map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span className="font-medium">{r.business_name}</span>
                <span className="text-xs text-muted-foreground">
                  {r.message_sent_at ? `sent ${r.message_sent_at.slice(0, 10)} via ${r.sent_channel ?? "?"}` : `rejected: ${r.reject_reason ?? ""}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
