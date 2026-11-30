import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { requireAdminPage } from "@/lib/data/user";
import { AdminHeading, AdminMfaRequired } from "@/components/admin-mfa-required";
import {
  BulkApprove,
  ConfirmAndPrepare,
  QueueOutcomeForm,
  RecoveryImportForm,
  DiscoveryRunForm,
  InvitationDraftView,
  PermissionForm,
  PreviewEditor,
  PromoteForm,
  ReviewButtons,
} from "@/components/acquisition/discovery-tools";
import { categoryArt } from "@/lib/category-art";
import { categoryLabel } from "@/lib/config";
import { parseDraft } from "@/lib/vendor-journey/draft";
import { discoveryLimits, sourceAvailability } from "@/lib/acquisition/discovery/config";
import { invitationDraft } from "@/lib/acquisition/discovery/invitation";
import { discoveryDb, previewsCreatedToday } from "@/lib/acquisition/discovery/store";
import type { ConsentStatus, DuplicateMatch, Evidence } from "@/lib/acquisition/discovery/types";

export const metadata: Metadata = { title: "Vendor acquisition", robots: { index: false, follow: false } };

type PreviewRow = {
  id: string;
  source: string;
  prospect_id: string | null;
  business_name: string;
  website: string | null;
  instagram: string | null;
  category: string | null;
  data: unknown;
  evidence: Evidence[];
  confidence: number;
  missing_fields: string[];
  needs_confirmation: string[];
  service_area: string;
  service_area_note: string | null;
  activity: string;
  activity_seen_at: string | null;
  duplicate_matches: DuplicateMatch[];
  consent_status: "none" | "documented" | "do_not_contact";
  permission_evidence: string | null;
  permission_at: string | null;
  status: string;
  review_note: string | null;
  promoted_draft_id: string | null;
  proposed_permission: string | null;
  owner_email: string | null;
  business_email: string | null;
  business_email_evidence_url: string | null;
  queue_id: string | null;
  created_at: string;
};
type QueueRowView = {
  id: string;
  business_name: string;
  kind: string;
  permission_class: string;
  status: string;
  category: string | null;
  next_action: string | null;
  earliest_send: string | null;
  channel: string | null;
  flag: string | null;
  pilot: string | null;
  message_sent_at: string | null;
  follow_up_sent_at: string | null;
  stop_stage: string | null;
  stop_reason: string | null;
  sai_minutes_spent: number | null;
};
type RunRow = { id: string; started_at: string; status: string; dry_run: boolean; sources: string[]; cost_cents: number; counts: Record<string, number> };
type DraftRow = { id: string; link_sent_at: string | null; claim_opened_at: string | null; claimed_at: string | null; ownership_verified_at: string | null; provider_id: string | null };

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "short" }) : "—");
const pct = (n: number) => `${Math.round(n * 100)}%`;

async function load() {
  const db = discoveryDb();
  if (!db) return null;
  const [previews, runs, prospects, today, queue] = await Promise.all([
    db
      .from("vendor_research_previews")
      .select(
        "id, source, prospect_id, business_name, website, instagram, category, data, evidence, confidence, missing_fields, needs_confirmation, service_area, service_area_note, activity, activity_seen_at, duplicate_matches, consent_status, permission_evidence, permission_at, status, review_note, promoted_draft_id, proposed_permission, owner_email, business_email, business_email_evidence_url, queue_id, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(200),
    db.from("vendor_discovery_runs").select("id, started_at, status, dry_run, sources, cost_cents, counts").order("started_at", { ascending: false }).limit(20),
    db.from("vendor_prospects").select("id, stage, consent_basis, consent_note, do_not_contact, replied_at"),
    previewsCreatedToday(db),
    db
      .from("vendor_recovery_queue")
      .select("id, business_name, kind, permission_class, status, category, next_action, earliest_send, channel, flag, pilot, message_sent_at, follow_up_sent_at, stop_stage, stop_reason, sai_minutes_spent")
      .order("priority")
      .limit(300),
  ]);
  if (previews.error) return { error: previews.error.message } as const;
  const rows = (previews.data ?? []) as PreviewRow[];
  const draftIds = rows.map((r) => r.promoted_draft_id).filter((v): v is string => !!v);
  const { data: drafts } = draftIds.length
    ? await db.from("vendor_listing_drafts").select("id, link_sent_at, claim_opened_at, claimed_at, ownership_verified_at, provider_id").in("id", draftIds)
    : { data: [] };

  // Incomplete listings: genuine (non-sample) listings missing photos or a package.
  const { data: listings } = await db.from("service_providers").select("id, name, status, service_type").eq("is_demo", false).in("status", ["draft", "pending_review", "approved"]).limit(300);
  const ids = (listings ?? []).map((l) => l.id as string);
  const [{ data: photos }, { data: packages }] = ids.length
    ? await Promise.all([
        db.from("portfolio_items").select("provider_id").in("provider_id", ids),
        db.from("vendor_packages").select("provider_id").in("provider_id", ids).eq("active", true),
      ])
    : [{ data: [] }, { data: [] }];
  const photoCount = new Map<string, number>();
  for (const p of photos ?? []) photoCount.set(p.provider_id as string, (photoCount.get(p.provider_id as string) ?? 0) + 1);
  const withPackage = new Set((packages ?? []).map((p) => p.provider_id as string));
  // Complete = the database's own rule (listing_completion(): per-category
  // photo minimum, package or quote details), so this view never disagrees
  // with submit and approval, whichever migrations are applied.
  const completion = new Map<string, { complete: boolean; minPhotos: number }>();
  await Promise.all(
    (listings ?? []).map(async (l) => {
      const { data } = await (db.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>)("listing_completion", {
        p_provider_id: l.id,
      });
      const r = (data as { complete: boolean; min_photos?: number }[] | null)?.[0];
      completion.set(l.id as string, { complete: r?.complete === true, minPhotos: r?.min_photos ?? 3 });
    })
  );
  const incomplete = (listings ?? [])
    .map((l) => ({
      ...l,
      photos: photoCount.get(l.id as string) ?? 0,
      hasPackage: withPackage.has(l.id as string),
      minPhotos: completion.get(l.id as string)?.minPhotos ?? 3,
    }))
    .filter((l) => completion.get(l.id as string)?.complete !== true);

  return {
    rows,
    runs: (runs.data ?? []) as RunRow[],
    drafts: new Map(((drafts ?? []) as DraftRow[]).map((d) => [d.id, d])),
    prospects: new Map((prospects.data ?? []).map((p) => [p.id as string, p])),
    today,
    incomplete,
    queue: (queue.data ?? []) as QueueRowView[],
  } as const;
}

function consentFor(r: PreviewRow, prospect?: { stage: string; consent_basis: string; do_not_contact: boolean }): ConsentStatus {
  if (r.consent_status === "do_not_contact" || prospect?.do_not_contact) return { status: "do_not_contact", summary: "Do not contact.", evidence: [], canPromote: false };
  if (r.consent_status === "documented") return { status: "documented", summary: `Permission ${r.permission_at}: ${r.permission_evidence}`, evidence: [], canPromote: true };
  const said = prospect && (prospect.stage === "interested" || prospect.consent_basis === "verbal" || prospect.consent_basis === "referral");
  return {
    status: "none",
    summary: said
      ? "They said they're interested: confirm they're happy for us to prepare a draft, then record it."
      : prospect?.consent_basis === "published_business_address"
        ? "Published business email: OK for one message, not permission to prepare a listing."
        : "No permission yet. Research only.",
    evidence: [],
    canPromote: false,
  };
}

function trackingLabel(d: DraftRow | undefined) {
  if (!d) return "Promoted";
  if (d.ownership_verified_at) return "Claimed, owner verified";
  if (d.claimed_at) return "Claimed, ownership check pending";
  if (d.claim_opened_at) return `Link opened ${fmt(d.claim_opened_at)}`;
  if (d.link_sent_at) return `Link sent ${fmt(d.link_sent_at)}`;
  return "Link not sent yet";
}

export default async function AdminVendorAcquisitionPage() {
  const { needsEnrol } = await requireAdminPage("/admin/vendor-acquisition");
  if (needsEnrol) return <AdminMfaRequired />;
  const data = await load();
  const limits = discoveryLimits();
  const sources = sourceAvailability();
  const sourcesNote = sources.filter((s) => !s.enabled).map((s) => `${s.label}: ${s.note}.`).join(" ");

  if (!data || "error" in data) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8">
        <AdminHeading title="Vendor acquisition" description="Research and prepare listings for real Sydney businesses. You stay in charge of every message, permission and approval." />
        <p className="rounded-2xl bg-warning/15 p-4 text-sm">
          The <code>vendor_research_previews</code> migration (20261204090000) isn&apos;t applied yet, so discovery isn&apos;t available.
        </p>
      </div>
    );
  }

  const { rows, runs, drafts, prospects, today, incomplete, queue } = data;
  const readyForLinks = rows.filter(
    (r) => (r.status === "needs_review" || r.status === "approved") && r.consent_status !== "do_not_contact" && (r.proposed_permission || r.consent_status === "documented"),
  );
  const previewByQueue = new Map(rows.filter((r) => r.queue_id).map((r) => [r.queue_id!, r]));
  const live = rows.filter((r) => r.status === "needs_review" || r.status === "approved");
  const promoted = rows.filter((r) => r.status === "promoted");
  const duplicates = rows.filter((r) => r.status === "duplicate" || r.duplicate_matches.some((m) => m.strength !== "possible"));
  const eligible = live.filter(
    (r) =>
      r.status === "needs_review" &&
      r.service_area === "sydney" &&
      r.activity !== "stale" &&
      Number(r.confidence) >= 0.6 &&
      !!r.category &&
      r.consent_status !== "do_not_contact" &&
      !r.duplicate_matches.some((m) => m.strength === "identity" || m.strength === "name"),
  );

  // Cost and conversion by category and source.
  const nonDryRuns = runs.filter((r) => !r.dry_run);
  const totalCost = nonDryRuns.reduce((s, r) => s + Number(r.cost_cents), 0);
  const groups = new Map<string, { prepared: number; approved: number; permission: number; promoted: number; claimed: number; verified: number }>();
  for (const r of rows) {
    for (const key of [`Category: ${r.category ? categoryLabel(r.category) : "unclear"}`, `Source: ${r.source.replace("_", " ")}`]) {
      const g = groups.get(key) ?? { prepared: 0, approved: 0, permission: 0, promoted: 0, claimed: 0, verified: 0 };
      g.prepared++;
      if (r.status === "approved" || r.status === "promoted") g.approved++;
      if (r.consent_status === "documented") g.permission++;
      if (r.status === "promoted") g.promoted++;
      const d = r.promoted_draft_id ? drafts.get(r.promoted_draft_id) : undefined;
      if (d?.claimed_at) g.claimed++;
      if (d?.ownership_verified_at) g.verified++;
      groups.set(key, g);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <AdminHeading
        title="Vendor acquisition"
        description="Research and prepare listings for real Sydney businesses. Previews are private research: a claim link needs the owner's documented yes, and nothing goes live until they claim, prove ownership, submit and we approve."
      />

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-semibold">Ready for claim links ({readyForLinks.length})</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Prepared listings for owners who said yes to us setting it up. Tick the ones you&apos;ve checked, confirm once, and copy each link with its messages.
        </p>
        <ConfirmAndPrepare
          items={readyForLinks.map((r) => ({
            id: r.id,
            business: r.business_name,
            evidence: (r.permission_evidence ?? r.proposed_permission)!,
            email: r.owner_email,
            businessEmail: r.business_email ? `${r.business_email} (on ${r.business_email_evidence_url})` : null,
            flag: r.queue_id ? (queue.find((q) => q.id === r.queue_id)?.flag ?? null) : null,
          }))}
        />
      </section>

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-semibold">Recovery queue ({queue.filter((q) => q.status !== "done").length} open or held)</h2>
        <p className="mb-3 text-sm text-muted-foreground">Interested prospects, accounts without a listing and incomplete listings, in one list. People who agreed to assisted onboarding come first.</p>
        <RecoveryImportForm />
        {queue.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  {["Class", "Business", "Kind", "Status", "Next", "Earliest", ""].map((h) => (
                    <th key={h} className="py-1 pr-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {queue.map((q) => {
                  const pv = previewByQueue.get(q.id);
                  return (
                    <tr key={q.id} className="border-t border-border/60 align-top">
                      <td className="py-1.5 pr-2 font-semibold">{q.permission_class}</td>
                      <td className="py-1.5 pr-2">
                        {q.business_name}
                        <span className="block text-xs text-muted-foreground">{q.category ? categoryLabel(q.category) : "category?"}{q.channel ? ` · ${q.channel}` : ""}</span>
                      </td>
                      <td className="py-1.5 pr-2 text-xs">{q.kind.replace(/_/g, " ")}</td>
                      <td className="py-1.5 pr-2 text-xs">
                        {q.status.replace(/_/g, " ")}
                        {pv ? ` · preview ${pv.status.replace(/_/g, " ")}` : ""}
                      </td>
                      <td className="py-1.5 pr-2 text-xs">{q.next_action}</td>
                      <td className="py-1.5 pr-2 text-xs">{q.earliest_send}</td>
                      <td className="py-1.5 text-xs">
                        {q.pilot && <span className="mb-1 block font-medium">{q.pilot}</span>}
                        <QueueOutcomeForm row={q} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Discover or enrich</h2>
        <DiscoveryRunForm dailyLeft={Math.max(0, limits.dailyLimit - today)} sourcesNote={sourcesNote} />
        <p className="mt-2 text-xs text-muted-foreground">
          Spend cap per run: {limits.spendCapCents ? `${limits.spendCapCents}c` : "0 (no paid calls)"}. Descriptions use the built-in writer unless the AI writer and a cap are set.
        </p>
      </section>

      <section className="mb-10 grid gap-3 sm:grid-cols-4">
        {[
          ["To review", live.filter((r) => r.status === "needs_review").length],
          ["Approved, awaiting permission", live.filter((r) => r.status === "approved" && r.consent_status !== "documented").length],
          ["Claim links made", promoted.length],
          ["Discovery cost", `$${(totalCost / 100).toFixed(2)}`],
        ].map(([label, value]) => (
          <div key={label as string} className="rounded-2xl border border-border p-4">
            <p className="text-2xl font-bold tabular-nums">{value}</p>
            <p className="text-sm text-muted-foreground">{label}</p>
          </div>
        ))}
      </section>

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-semibold">Bulk review ({eligible.length} pass every check)</h2>
        <p className="mb-3 text-sm text-muted-foreground">Greater Sydney, active, a clear category, no duplicate, not do-not-contact, confidence ≥ 60%.</p>
        <BulkApprove items={eligible.map((r) => ({ id: r.id, label: `${r.business_name} · ${r.category ? categoryLabel(r.category) : "?"} · ${pct(Number(r.confidence))}` }))} />
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Previews ({live.length})</h2>
        {live.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet. Run a check above.</p>
        ) : (
          <ul className="space-y-4">
            {live.map((r) => {
              const d = parseDraft(r.data);
              const prospect = r.prospect_id ? prospects.get(r.prospect_id) : undefined;
              const consent = consentFor(r, prospect as never);
              const invite = invitationDraft({ businessName: r.business_name, evidence: r.evidence, data: d, category: r.category, consent });
              const art = r.category ? categoryArt(r.category) : null;
              return (
                <li key={r.id} className="rounded-2xl border border-border p-4">
                  <div className="flex gap-3">
                    {art && <Image src={art} alt="" width={56} height={56} className="size-14 shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="font-semibold">
                          {r.business_name}{" "}
                          <span className="font-normal text-muted-foreground">
                            · {r.category ? categoryLabel(r.category) : "category unclear"} · {d.city || "area unknown"}
                          </span>
                        </p>
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
                          {r.status === "approved" ? "Approved" : "To review"} · {pct(Number(r.confidence))}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {r.service_area === "sydney" ? "Greater Sydney" : r.service_area === "outside" ? "Outside Sydney" : "Area unknown"}
                        {r.service_area_note ? ` (${r.service_area_note})` : ""} · Activity: {r.activity}
                        {r.activity_seen_at ? ` (${r.activity_seen_at})` : ""} · Source: {r.source.replace("_", " ")}
                        {r.review_note ? ` · ${r.review_note}` : ""}
                      </p>
                      <p className="mt-2 whitespace-pre-wrap text-sm">{d.bio}</p>
                      <p className="mt-2 text-xs">
                        <span className="font-medium">Missing:</span> {r.missing_fields.join(", ") || "nothing"} · <span className="font-medium">Confirm:</span> {r.needs_confirmation.join(", ") || "nothing"}
                      </p>
                      {r.duplicate_matches.length > 0 && (
                        <p className="mt-1 text-xs text-destructive-text">
                          Possible duplicates: {r.duplicate_matches.map((m) => `${m.kind} "${m.label}" (${m.matchedOn})`).join("; ")}
                        </p>
                      )}
                      <p className={`mt-1 text-xs ${consent.status === "do_not_contact" ? "text-destructive-text" : "text-muted-foreground"}`}>Permission: {consent.summary}</p>
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs font-medium">Evidence ({r.evidence.length})</summary>
                        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {r.evidence.map((e, i) => (
                            <li key={i}>
                              <span className="font-medium text-foreground">{e.field}</span>: {e.value} · {e.method}
                              {e.source_url && (
                                <>
                                  {" · "}
                                  <a href={e.source_url} target="_blank" rel="noopener noreferrer nofollow" className="underline">
                                    source
                                  </a>
                                </>
                              )}{" "}
                              · {fmt(e.fetched_at)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </div>
                  </div>
                  <PreviewEditor id={r.id} draft={d} />
                  <ReviewButtons id={r.id} status={r.status} />
                  {consent.status !== "do_not_contact" && (
                    <>
                      {invite.stage === "ask_permission" && <InvitationDraftView id={r.id} stage={invite.stage} messages={invite.messages} />}
                      {r.consent_status !== "documented" && <PermissionForm id={r.id} />}
                      {r.status === "approved" && r.consent_status === "documented" && <PromoteForm id={r.id} />}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Claim links and claims ({promoted.length})</h2>
        {promoted.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {promoted.map((r) => (
                <tr key={r.id} className="border-t border-border/60">
                  <td className="py-1.5">{r.business_name}</td>
                  <td className="py-1.5 text-muted-foreground">{r.category ? categoryLabel(r.category) : "—"}</td>
                  <td className="py-1.5 text-right">{trackingLabel(r.promoted_draft_id ? drafts.get(r.promoted_draft_id) : undefined)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Manage links and ownership checks in <Link href="/admin/vendor-drafts" className="underline">Vendor drafts</Link>.
        </p>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Duplicates found ({duplicates.length})</h2>
        {duplicates.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {duplicates.slice(0, 50).map((r) => (
              <li key={r.id}>
                <span className="font-medium">{r.business_name}</span>{" "}
                <span className="text-muted-foreground">→ {r.duplicate_matches.map((m) => `${m.kind} "${m.label}" by ${m.matchedOn.replace("_", " ")}`).join("; ") || r.review_note}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Conversion by category and source</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 font-medium"> </th>
              {["Prepared", "Approved", "Permission", "Link made", "Claimed", "Verified"].map((h) => (
                <th key={h} className="py-1 text-right font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...groups.entries()].sort().map(([k, g]) => (
              <tr key={k} className="border-t border-border/60">
                <td className="py-1.5">{k}</td>
                {[g.prepared, g.approved, g.permission, g.promoted, g.claimed, g.verified].map((v, i) => (
                  <td key={i} className="py-1.5 text-right tabular-nums">
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">
          {nonDryRuns.length} saved runs, ${(totalCost / 100).toFixed(2)} spent
          {rows.length ? `, ${(totalCost / rows.length).toFixed(2)}c per preview` : ""}.
        </p>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Incomplete listings ({incomplete.length})</h2>
        {incomplete.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {incomplete.slice(0, 50).map((l) => (
                <tr key={l.id as string} className="border-t border-border/60">
                  <td className="py-1.5">{l.name as string}</td>
                  <td className="py-1.5 text-muted-foreground">{l.status as string}</td>
                  <td className="py-1.5 text-right text-xs">
                    {l.photos < l.minPhotos ? `${l.photos}/${l.minPhotos} photos` : ""}
                    {l.photos < l.minPhotos && !l.hasPackage ? " · " : ""}
                    {!l.hasPackage ? "no package (or quote details)" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Recent runs</h2>
        <ul className="space-y-1 text-xs text-muted-foreground">
          {runs.map((r) => (
            <li key={r.id}>
              {fmt(r.started_at)} · {r.status} · {r.sources.join(", ")} · {r.counts?.prepared ?? 0} prepared · {Number(r.cost_cents).toFixed(2)}c
            </li>
          ))}
          {runs.length === 0 && <li>None yet.</li>}
        </ul>
        <ul className="mt-4 space-y-0.5 text-xs text-muted-foreground">
          {sources.map((s) => (
            <li key={s.id}>
              {s.enabled ? "●" : "○"} {s.label}: {s.note}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
