"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { decideOutreachDraftAction, type ApprovalState } from "@/lib/actions/admin-outreach-approvals";
import { KIND_LABEL, splitMessages, type ApprovalRow } from "@/lib/acquisition/approvals";

// One draft, one decision. Approving sends nothing: approved text goes out by
// hand in the attended 10am session. There is deliberately no "approve all".

const gateTone: Record<string, string> = {
  PASS: "bg-success/15",
  WARN: "bg-warning/15",
  FAIL: "bg-destructive/10 text-destructive-text",
  HELD: "bg-destructive/10 text-destructive-text",
};

export function ApprovalCard({ row }: { row: ApprovalRow }) {
  const [mode, setMode] = useState<"view" | "edit" | "reject">("view");
  const [text, setText] = useState(row.messages.join("\n\n"));
  const [reason, setReason] = useState("");
  const [state, setState] = useState<ApprovalState>(null);
  const [pending, start] = useTransition();
  const blocked = row.gate === "FAIL" || row.gate === "HELD";
  const held = row.status === "held";

  const decide = (input: Record<string, unknown>) =>
    start(async () => setState(await decideOutreachDraftAction({ id: row.id, ...input })));

  if (state?.success) {
    return <p className="rounded-2xl border border-border p-4 text-sm text-muted-foreground">{row.business_name}: {state.message}</p>;
  }

  return (
    <article className="rounded-2xl border border-border p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">
          {row.business_name}
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {KIND_LABEL[row.kind] ?? row.kind} · {row.channel ?? "channel?"} · by {row.drafted_by ?? "?"}
          </span>
        </p>
        {row.gate && <span className={`rounded-full px-2 py-0.5 text-xs ${gateTone[row.gate]}`}>{row.gate}</span>}
      </header>
      {row.why && <p className="mt-2 text-sm"><span className="font-medium">Why this person: </span>{row.why}</p>}
      {row.gate_reasons && <p className="mt-1 text-xs text-muted-foreground">Check: {row.gate_reasons}</p>}

      {mode === "edit" ? (
        <div className="mt-3">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} aria-label="Messages; a blank line starts the next message" />
          <p className="mt-1 text-xs text-muted-foreground">A blank line starts a new message. The pre-send check runs again before it goes out.</p>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {row.messages.map((m, i) => (
            <blockquote key={i} className="whitespace-pre-wrap rounded-xl bg-secondary px-3 py-2 text-sm">{m}</blockquote>
          ))}
        </div>
      )}

      {mode === "reject" && (
        <Input className="mt-3" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why not? (e.g. already live, wrong person)" aria-label="Reason for rejecting" />
      )}

      {state?.error && <p role="alert" className="mt-2 text-sm text-destructive-text">{state.error}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {mode === "view" && (
          <>
            {!blocked && !held && <Button size="sm" disabled={pending} onClick={() => decide({ decision: "approve" })}>Approve</Button>}
            {!held && <Button size="sm" variant="outline" disabled={pending} onClick={() => setMode("edit")}>Edit and approve</Button>}
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setMode("reject")}>Reject</Button>
          </>
        )}
        {mode === "edit" && (
          <>
            <Button size="sm" disabled={pending} onClick={() => decide({ decision: "edit", messages: splitMessages(text) })}>Approve edited text</Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setMode("view")}>Cancel</Button>
          </>
        )}
        {mode === "reject" && (
          <>
            <Button size="sm" variant="destructive" disabled={pending} onClick={() => decide({ decision: "reject", reason })}>Reject</Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setMode("view")}>Cancel</Button>
          </>
        )}
        {pending && <Loader2 className="size-4 animate-spin self-center" aria-label="Saving" />}
      </div>
    </article>
  );
}
