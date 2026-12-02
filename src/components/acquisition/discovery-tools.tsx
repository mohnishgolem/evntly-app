"use client";

import { useActionState, useState, useTransition } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EVENT_TYPES, LAUNCH_CATEGORIES, VENDOR_CATEGORIES } from "@/lib/config";
import {
  bulkApproveAction,
  confirmAndPrepareLinksAction,
  importRecoveryQueueAction,
  recordQueueOutcomeAction,
  type PreparedLink,
  invitationCopiedAction,
  promotePreviewAction,
  recordPermissionAction,
  reviewPreviewAction,
  runDiscoveryAction,
  updatePreviewAction,
  type DiscoveryState,
} from "@/lib/actions/admin-discovery";
import type { ListingDraft } from "@/lib/vendor-journey/draft";

// Client pieces of Admin → Vendor Acquisition. Every action re-checks the
// admin session (MFA) on the server; nothing here sends a message.

function Result({ state }: { state: DiscoveryState }) {
  if (!state) return null;
  return (
    <div role="status" className={`mt-3 rounded-2xl p-3 text-sm ${state.error ? "bg-destructive/10 text-destructive-text" : "bg-secondary"}`}>
      <p className="font-medium">{state.error ?? state.message ?? "Done."}</p>
      {!!state.details?.length && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
          {state.details.slice(0, 30).map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DiscoveryRunForm({ dailyLeft, sourcesNote }: { dailyLeft: number; sourcesNote: string }) {
  const [state, action, pending] = useActionState(runDiscoveryAction, null);
  const [mode, setMode] = useState<"queue" | "prospects" | "csv" | "auto">("queue");
  return (
    <form action={action} className="space-y-3 rounded-2xl border border-border p-4">
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="sr-only">What to research</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="mode" value="queue" checked={mode === "queue"} onChange={() => setMode("queue")} />
          Recovery queue (said yes / interested)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="mode" value="prospects" checked={mode === "prospects"} onChange={() => setMode("prospects")} />
          Enrich existing prospects
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="mode" value="auto" checked={mode === "auto"} onChange={() => setMode("auto")} />
          Find new businesses (free sources)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="mode" value="csv" checked={mode === "csv"} onChange={() => setMode("csv")} />
          Discover from a research CSV
        </label>
      </fieldset>
      {mode === "auto" && (
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1 text-sm font-medium">Categories (fewest live listings first)</legend>
          {["celebrant", "florist", "makeup_artist", "cakes_desserts", "event_planner", "decorator", "venue"].map((c) => (
            <label key={c} className="flex items-center gap-1.5">
              <input type="checkbox" name="category" value={c} defaultChecked /> {VENDOR_CATEGORIES.find((v) => v.value === c)?.label ?? c}
            </label>
          ))}
        </fieldset>
      )}
      {mode === "csv" && (
        <div className="space-y-2">
          <Label htmlFor="disc-file">Lead-finder CSV (business_name, category, suburb, website, instagram, email, abn, source_url, notes)</Label>
          <Input id="disc-file" name="file" type="file" accept=".csv,text/csv" />
          <Textarea name="csv" rows={3} placeholder="…or paste the rows here" />
        </div>
      )}
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <Label htmlFor="disc-limit">Businesses this run</Label>
          <Input id="disc-limit" name="limit" type="number" min={1} max={Math.max(1, dailyLeft)} defaultValue={Math.min(10, Math.max(1, dailyLeft))} className="mt-1 w-28" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="dryRun" defaultChecked /> Check only (save nothing)
        </label>
        <Button type="submit" disabled={pending || dailyLeft <= 0}>
          {pending && <Loader2 className="animate-spin" aria-hidden />} Run
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {dailyLeft} left today. {sourcesNote} Websites are read politely (robots.txt, 2 s between pages per site). Nobody is contacted.
      </p>
      <Result state={state} />
    </form>
  );
}

const categories = VENDOR_CATEGORIES.filter((c) => LAUNCH_CATEGORIES.includes(c.value));

export function PreviewEditor({ id, draft }: { id: string; draft: ListingDraft }) {
  const [d, setD] = useState(draft);
  const [state, setState] = useState<DiscoveryState>(null);
  const [pending, start] = useTransition();
  return (
    <details className="mt-3 rounded-xl border border-border/70 p-3">
      <summary className="cursor-pointer text-sm font-medium">Edit preview</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`n-${id}`}>Business name</Label>
          <Input id={`n-${id}`} value={d.businessName} onChange={(e) => setD({ ...d, businessName: e.target.value })} className="mt-1" />
        </div>
        <div>
          <Label htmlFor={`c-${id}`}>Category</Label>
          <select id={`c-${id}`} value={d.serviceType} onChange={(e) => setD({ ...d, serviceType: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 text-sm">
            <option value="">Choose…</option>
            {categories.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor={`l-${id}`}>Based in</Label>
          <Input id={`l-${id}`} value={d.city} onChange={(e) => setD({ ...d, city: e.target.value })} className="mt-1" />
        </div>
        <fieldset>
          <legend className="text-sm font-medium">Events</legend>
          <div className="mt-1 flex flex-wrap gap-3">
            {EVENT_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-1.5 text-sm">
                <Checkbox
                  checked={d.eventTypes.includes(t)}
                  onCheckedChange={(v) => setD({ ...d, eventTypes: v === true ? [...d.eventTypes, t] : d.eventTypes.filter((x) => x !== t) })}
                />
                {t}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="sm:col-span-2">
          <Label htmlFor={`b-${id}`}>About (only what their own pages say; no prices, awards or years)</Label>
          <Textarea id={`b-${id}`} rows={4} value={d.bio} onChange={(e) => setD({ ...d, bio: e.target.value })} className="mt-1" />
        </div>
      </div>
      <Button type="button" variant="raised" className="mt-3" disabled={pending} onClick={() => start(async () => setState(await updatePreviewAction(id, d)))}>
        Save changes
      </Button>
      <Result state={state} />
    </details>
  );
}

export function ReviewButtons({ id, status }: { id: string; status: string }) {
  const [state, setState] = useState<DiscoveryState>(null);
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const act = (decision: string) => start(async () => setState(await reviewPreviewAction({ id, decision, note })));
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        {status !== "approved" && (
          <Button type="button" size="sm" disabled={pending} onClick={() => act("approved")}>
            Approve preview
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => act("duplicate")}>
          Duplicate
        </Button>
        <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={() => act("rejected")}>
          Reject
        </Button>
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="h-7 max-w-56 text-xs" aria-label="Review note" />
      </div>
      <Result state={state} />
    </div>
  );
}

export function PermissionForm({ id }: { id: string }) {
  const [evidence, setEvidence] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [confirm, setConfirm] = useState(false);
  const [state, setState] = useState<DiscoveryState>(null);
  const [pending, start] = useTransition();
  return (
    <details className="mt-3 rounded-xl border border-border/70 p-3">
      <summary className="cursor-pointer text-sm font-medium">Record the owner&apos;s permission</summary>
      <div className="mt-3 space-y-2">
        <Textarea rows={2} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Who said yes, how and when, e.g. 'IG DM from @studio, 29 Nov: yes, happy for you to set it up'" aria-label="Permission evidence" />
        <div className="flex flex-wrap items-center gap-3">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" aria-label="Date they said yes" />
          <label className="flex items-start gap-2 text-xs">
            <Checkbox checked={confirm} onCheckedChange={(v) => setConfirm(v === true)} className="mt-0.5" />
            The owner said yes to us preparing a draft. A published email or profile is not permission.
          </label>
        </div>
        <Button type="button" size="sm" variant="raised" disabled={pending} onClick={() => start(async () => setState(await recordPermissionAction({ id, evidence, date, confirm })))}>
          Save permission
        </Button>
      </div>
      <Result state={state} />
    </details>
  );
}

function CopyBox({ text, onCopy }: { text: string; onCopy?: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2">
      <p className="flex-1 whitespace-pre-wrap rounded-xl bg-secondary p-2 text-sm">{text}</p>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Copy message"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          onCopy?.();
        }}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </div>
  );
}

export function InvitationDraftView({ id, stage, messages }: { id: string; stage: string; messages: string[] }) {
  return (
    <details className="mt-3 rounded-xl border border-border/70 p-3">
      <summary className="cursor-pointer text-sm font-medium">{stage === "send_claim_link" ? "Message with the claim link" : "Ask first (no link)"}: draft to copy</summary>
      <p className="mt-2 text-xs text-muted-foreground">Send these yourself as separate short messages, in the thread where you know them. Nothing is sent from here.</p>
      <div className="mt-2 space-y-2">
        {messages.map((m, i) => (
          <CopyBox key={i} text={m} onCopy={i === 0 ? () => void invitationCopiedAction(id, stage) : undefined} />
        ))}
      </div>
    </details>
  );
}

export function PromoteForm({ id }: { id: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<DiscoveryState>(null);
  const [pending, start] = useTransition();
  if (state?.link) {
    return (
      <div role="status" className="mt-3 rounded-2xl bg-secondary p-4">
        <p className="text-sm font-semibold">Claim link (shown once: copy it now)</p>
        <CopyBox text={state.link} />
        <p className="mt-2 text-xs text-muted-foreground">
          Prepared through Vendor Drafts. Send it yourself. Without an owner email, they prove ownership with a code from the business&apos;s own account before the listing can be approved.
        </p>
      </div>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Owner's email, only if they gave it to you" className="h-8 max-w-72 text-sm" aria-label="Owner email (optional)" />
      <Button type="button" size="sm" disabled={pending} onClick={() => start(async () => setState(await promotePreviewAction({ id, ownerEmail: email })))}>
        {pending && <Loader2 className="animate-spin" aria-hidden />} Create claim link
      </Button>
      <Result state={state} />
    </div>
  );
}

export function BulkApprove({ items }: { items: { id: string; label: string }[] }) {
  const [selected, setSelected] = useState<string[]>(items.map((i) => i.id));
  const [state, setState] = useState<DiscoveryState>(null);
  const [pending, start] = useTransition();
  if (!items.length) return <p className="text-sm text-muted-foreground">No previews pass every automatic check right now.</p>;
  return (
    <div className="rounded-2xl border border-border p-4">
      <ul className="grid gap-1 sm:grid-cols-2">
        {items.map((i) => (
          <li key={i.id}>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={selected.includes(i.id)} onCheckedChange={(v) => setSelected((s) => (v === true ? [...s, i.id] : s.filter((x) => x !== i.id)))} />
              {i.label}
            </label>
          </li>
        ))}
      </ul>
      <Button type="button" size="sm" className="mt-3" disabled={pending || !selected.length} onClick={() => start(async () => setState(await bulkApproveAction(selected)))}>
        Approve {selected.length} previews
      </Button>
      <p className="mt-2 text-xs text-muted-foreground">Approving checks the research. It isn&apos;t permission: each still needs the owner&apos;s yes before a claim link.</p>
      <Result state={state} />
    </div>
  );
}

export function RecoveryImportForm() {
  const [state, action, pending] = useActionState(importRecoveryQueueAction, null);
  return (
    <form action={action} className="space-y-3 rounded-2xl border border-border p-4">
      <div className="space-y-2">
        <Label htmlFor="rq-file">Recovery pack CSV (e.g. outreach/12-recovery-pack-1-dec.csv)</Label>
        <Input id="rq-file" name="file" type="file" accept=".csv,text/csv" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="mode" value="check" variant="raised" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />} Check only
        </Button>
        <Button type="submit" name="mode" value="import" disabled={pending}>
          Import
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Check first: it writes nothing. Import adds or updates queue rows (same person = same row). Nobody is contacted.</p>
      <Result state={state} />
    </form>
  );
}

export function ConfirmAndPrepare({ items }: { items: { id: string; business: string; evidence: string; email: string | null; businessEmail?: string | null; flag?: string | null }[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<(DiscoveryState & { prepared?: PreparedLink[] }) | null>(null);
  const [pending, start] = useTransition();
  if (!items.length) return <p className="text-sm text-muted-foreground">No one with a recorded yes is waiting. Record a yes on a preview below, or import the recovery queue.</p>;
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.id} className="rounded-2xl border border-border p-3">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={selected.includes(i.id)} onCheckedChange={(v) => setSelected((s) => (v === true ? [...s, i.id] : s.filter((x) => x !== i.id)))} />
              <span>
                <span className="font-semibold">{i.business}</span>
                <span className="block text-xs text-muted-foreground">Their yes: {i.evidence}</span>
                <span className="block text-xs text-muted-foreground">{i.email ? `Claim locked to ${i.email}` : "No email: they prove ownership with a code from the business's own account"}</span>
                {i.businessEmail && <span className="block text-xs text-muted-foreground">Business email for verification only: {i.businessEmail}</span>}
                {i.flag && <span className="mt-1 block text-xs font-medium text-warning-text">Check first: {i.flag}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox className="mt-0.5" checked={confirm} onCheckedChange={(v) => setConfirm(v === true)} />
        I&apos;ve checked each quoted yes: the owner agreed to Evntly preparing a draft for them. (A published email or profile isn&apos;t permission.)
      </label>
      <Button type="button" disabled={pending || !selected.length || !confirm} onClick={() => start(async () => setResult(await confirmAndPrepareLinksAction({ ids: selected, confirm })))}>
        {pending && <Loader2 className="animate-spin" aria-hidden />} Create {selected.length || ""} claim link{selected.length === 1 ? "" : "s"}
      </Button>
      <Result state={result} />
      {!!result?.prepared?.length && (
        <ul className="space-y-3">
          {result.prepared.map((p) => (
            <li key={p.previewId} className="rounded-2xl bg-secondary/60 p-3">
              <p className="text-sm font-semibold">{p.business}</p>
              {p.error ? (
                <p className="text-sm text-destructive-text">{p.error}</p>
              ) : (
                <div className="mt-2 space-y-2">
                  <p className="text-xs text-muted-foreground">Claim link (shown once). Send these as separate short messages in the thread where they said yes.</p>
                  <CopyBox text={p.link!} />
                  {p.messages.map((m, i) => (
                    <CopyBox key={i} text={m} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const STOPS: [string, string][] = [
  ["", "Still going"],
  ["no_reply", "No reply"],
  ["declined", "Said no (mark do-not-contact)"],
  ["not_opened", "Link not opened"],
  ["opened_not_claimed", "Opened, didn't save"],
  ["claimed_not_verified", "Saved, ownership not verified"],
  ["verified_not_complete", "Verified, photos/package missing"],
  ["complete_not_submitted", "Complete, not submitted"],
  ["submitted_not_approved", "Submitted, not approved yet"],
  ["live", "Live"],
];
const local = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");

export function QueueOutcomeForm({
  row,
}: {
  row: { id: string; pilot: string | null; message_sent_at: string | null; follow_up_sent_at: string | null; stop_stage: string | null; stop_reason: string | null; sai_minutes_spent: number | null };
}) {
  const [f, setF] = useState({
    pilot: row.pilot ?? "",
    messageSentAt: local(row.message_sent_at),
    followUpSentAt: local(row.follow_up_sent_at),
    stopStage: row.stop_stage ?? "",
    stopReason: row.stop_reason ?? "",
    saiMinutes: row.sai_minutes_spent == null ? "" : String(row.sai_minutes_spent),
  });
  const [state, setState] = useState<DiscoveryState>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <details>
      <summary className="cursor-pointer text-xs font-medium">Track</summary>
      <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={f.pilot === "pilot-1"} onChange={(e) => setF({ ...f, pilot: e.target.checked ? "pilot-1" : "" })} /> In pilot 1
        </label>
        <label>
          Message sent
          <Input type="datetime-local" value={f.messageSentAt} onChange={set("messageSentAt")} className="mt-0.5 h-8" />
        </label>
        <label>
          The one follow-up (7+ days later)
          <Input type="datetime-local" value={f.followUpSentAt} onChange={set("followUpSentAt")} className="mt-0.5 h-8" />
        </label>
        <label>
          Where they stopped
          <select value={f.stopStage} onChange={set("stopStage")} className="mt-0.5 h-8 w-full rounded-lg border border-border bg-background px-2">
            {STOPS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="sm:col-span-2">
          Their answer to &quot;What stopped you?&quot; (their words)
          <Input value={f.stopReason} onChange={set("stopReason")} maxLength={500} className="mt-0.5 h-8" />
        </label>
        <label>
          Your minutes on them so far
          <Input inputMode="numeric" value={f.saiMinutes} onChange={set("saiMinutes")} className="mt-0.5 h-8" />
        </label>
      </div>
      <Button
        type="button"
        size="sm"
        variant="raised"
        className="mt-2"
        disabled={pending}
        onClick={() =>
          start(async () =>
            setState(
              await recordQueueOutcomeAction({
                id: row.id,
                ...f,
                // The browser's local (Sydney) time → an ISO instant.
                messageSentAt: f.messageSentAt ? new Date(f.messageSentAt).toISOString() : "",
                followUpSentAt: f.followUpSentAt ? new Date(f.followUpSentAt).toISOString() : "",
              }),
            ),
          )
        }
      >
        Save
      </Button>
      <Result state={state} />
    </details>
  );
}
