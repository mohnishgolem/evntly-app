import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { categoryLabel } from "@/lib/config";
import { DEFAULT_RUN_CONFIG, runDiscovery } from "@/lib/acquisition/discovery/engine";
import { PoliteFetcher } from "@/lib/acquisition/discovery/fetcher";
import { osmCandidates } from "@/lib/acquisition/discovery/free-sources";
import { invitationDraft } from "@/lib/acquisition/discovery/invitation";
import { DuplicateIndex, duplicateVerdict, type KnownRecord } from "@/lib/acquisition/discovery/match";
import { candidateFromQueue, parseRecoveryPack, queueSummary } from "@/lib/acquisition/discovery/recovery";
import { candidatesFromCsv } from "@/lib/acquisition/discovery/sources";
import type { Candidate, ResearchPreview } from "@/lib/acquisition/discovery/types";
import { LLM_PRICING, llmCostCents } from "@/lib/acquisition/discovery/writer";

// Discovery dry run 2: the recovery queue end to end, plus new businesses.
// No database writes anywhere (production was read with SELECT only, into
// the inputs below). Claim links are NOT created: the step that would call
// prepare_assisted_draft is simulated, with [CLAIM LINK] left in place.
//   DRYRUN_IN=<dir: index.json, prospects.json, new-candidates.csv>
//   PACK=<recovery pack CSV> DRYRUN_OUT=<git-excluded dir>
//   npx vitest run --config scripts/discovery/vitest.config.ts scripts/discovery/dry-run-2.run.ts

const IN = process.env.DRYRUN_IN ?? "";
const OUT = process.env.DRYRUN_OUT ?? "";
const PACK = process.env.PACK ?? "";

type Index = { listings: (string | null)[][]; drafts: (string | null)[][]; waitlist: (string | null)[][]; accounts: (string | null)[][] };

function knownRecords(index: Index): KnownRecord[] {
  return [
    ...index.listings.map(([id, name, abn, social, email, contact]) => ({ kind: "listing" as const, id: id!, label: (name ?? "").trim(), names: [name], websites: [social], instagrams: [social], abns: [abn], emails: [email], persons: [contact] })),
    ...index.drafts.map(([id, name, website, ig, email]) => ({ kind: "draft" as const, id: id!, label: name ?? "", names: [name], websites: [website], instagrams: [ig], emails: [email] })),
    ...index.waitlist.map(([id, business, first, email, ig]) => ({ kind: "waitlist" as const, id: id!, label: business ?? first ?? "", names: [business], emails: [email], instagrams: [ig] })),
    ...index.accounts.map(([id, email, full]) => ({ kind: "account" as const, id: id!, label: (full ?? email ?? "").trim(), names: [full], emails: [email], persons: [full] })),
  ];
}

const md = (s: string | null | undefined) => (s ?? "").replace(/\|/g, "/").replace(/\n/g, " ");

it("discovery dry run 2", { timeout: 20 * 60_000 }, async () => {
  if (!IN || !OUT || !PACK) throw new Error("Set DRYRUN_IN, DRYRUN_OUT and PACK.");
  mkdirSync(path.join(OUT, "samples"), { recursive: true });
  const index = JSON.parse(readFileSync(path.join(IN, "index.json"), "utf8")) as Index;
  const prospects = new Map(
    (JSON.parse(readFileSync(path.join(IN, "prospects.json"), "utf8")) as (string | boolean | null)[][]).map((p) => [
      p[0] as string,
      { website: p[1] as string | null, email: p[2] as string | null, phone: p[3] as string | null, instagram: p[4] as string | null, stage: p[5] as string, consent_basis: p[6] as string, do_not_contact: p[7] as boolean, replied_at: p[8] as string | null, source_url: p[9] as string | null },
    ]),
  );

  // 1. Recovery pack → queue (the import's check-only mode: nothing written).
  const pack = parseRecoveryPack(readFileSync(PACK, "utf8"));
  const summary = queueSummary(pack.rows);
  writeFileSync(
    path.join(OUT, "queue-import-check.md"),
    [
      "# Recovery queue import: check-only result",
      "",
      `File: ${path.basename(PACK)}. Nothing was written. ${pack.rows.length} queue rows after de-duplication.`,
      "",
      `- By permission class: ${Object.entries(summary.byClass).map(([k, v]) => `${k} ${v}`).join(", ")}`,
      `- By kind: ${Object.entries(summary.byKind).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")}`,
      `- By status: ${Object.entries(summary.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`,
      `- Duplicates merged: ${pack.duplicates.length ? pack.duplicates.join("; ") : "none"}`,
      `- Problems: ${pack.errors.length ? pack.errors.join("; ") : "none"}`,
      "",
      "| Priority | Class | Business | Kind | Status | Category | Claim email (source) | Earliest send |",
      "|---|---|---|---|---|---|---|---|",
      ...pack.rows.map((r) => `| ${r.priority} | ${r.permission_class} | ${md(r.business_name)} | ${r.kind.replace(/_/g, " ")} | ${r.status} | ${r.category ?? "?"} | ${r.owner_email ? `${r.owner_email} (${r.owner_email_source})` : "none (code check)"} | ${md(r.earliest_send)} |`),
    ].join("\n"),
  );

  const queueCandidates: Candidate[] = pack.rows
    .filter((r) => r.kind === "interested_prospect" && r.status === "open")
    .slice(0, 12)
    .map((r) => {
      const p = r.prospect_id ? prospects.get(r.prospect_id) : undefined;
      const c = candidateFromQueue(r, p ? { stage: p.stage, consent_basis: p.consent_basis, consent_note: null, do_not_contact: p.do_not_contact, replied_at: p.replied_at } : null)!;
      return p ? { ...c, website: c.website ?? p.website, instagram: c.instagram ?? p.instagram, email: p.email, phone: p.phone, sourceUrl: p.source_url } : c;
    });

  const fetcher = new PoliteFetcher({ timeoutMs: 12_000 });

  // 2. Free automatic discovery (OpenStreetMap), time-boxed. Reported, not
  //    counted in the 20, so the batch stays comparable with run 1.
  const osmStart = Date.now();
  const osmFetcher = new PoliteFetcher({ timeoutMs: 25_000, retries: 0 });
  const osm = await osmCandidates(osmFetcher, ["florist", "cakes_desserts", "venue"], { perCategory: 10 });
  const osmMs = Date.now() - osmStart;

  // 3. New businesses researched from permitted sources (web search → CSV).
  const csv = candidatesFromCsv(readFileSync(path.join(IN, "new-candidates.csv"), "utf8"));
  const candidates = [...queueCandidates, ...csv.candidates];
  const dupIndex = new DuplicateIndex(knownRecords(index));

  const started = Date.now();
  const result = await runDiscovery(candidates, { ...DEFAULT_RUN_CONFIG, sources: ["recovery_queue", "csv_import", "website"], businessLimit: 20, dailyRemaining: 40, spendCapCents: 0 }, {
    fetcher,
    findDuplicates: (c, exclude) => dupIndex.find(c, exclude),
    llmWriter: null,
  });
  const wallMs = Date.now() - started;

  // 4. The bulk "confirm and create claim links" step, simulated: which
  //    previews would get a link, and the exact messages (link left as a placeholder).
  const ready = result.previews.filter((p) => p.proposedPermission && p.consent.status !== "do_not_contact" && p.serviceArea.verdict !== "outside" && duplicateVerdict(p.duplicates) !== "duplicate");
  writeFileSync(
    path.join(OUT, "claim-links-simulated.md"),
    [
      "# Claim links: what the one-click step would return (simulated)",
      "",
      "No drafts or links were created. In the workspace, ticking these and confirming once calls #109's prepare_assisted_draft for each and returns the real link in place of [CLAIM LINK].",
      "",
      ...ready.flatMap((p) => [
        `## ${p.businessName}`,
        "",
        `- Their yes: ${p.proposedPermission}`,
        `- Claim locked to: ${p.ownerEmail ? `${p.ownerEmail} (${p.ownerEmailSource})` : "no email: ownership code from the business's own account"}`,
        `- Category ${p.data.serviceType || "?"}, ${p.data.city || "area ?"}, events: ${p.data.eventTypes.join(", ") || "?"}`,
        "",
        ...(p.packMessages.some((m) => m.includes("[CLAIM LINK]")) ? p.packMessages : invitationDraft({ ...p, consent: { ...p.consent, status: "documented", canPromote: true } }, "[CLAIM LINK]").messages).map((m, i) => `${i + 1}. ${m}`),
        "",
      ]),
      ...(ready.length ? [] : ["None."]),
    ].join("\n"),
  );

  // 5. Accuracy worksheet: every generated field with its source, for a hand check.
  const fields = (p: ResearchPreview) => [
    ["businessName", p.data.businessName],
    ["category", p.data.serviceType || p.category || ""],
    ["city", p.data.city],
    ["eventTypes", p.data.eventTypes.join("; ")],
    ["instagram", p.data.instagram],
    ["website", p.data.website],
    ["abn", p.abn ?? ""],
    ["serviceArea", p.serviceArea.verdict],
    ["activity", p.activity.verdict],
    ["duplicate", duplicateVerdict(p.duplicates)],
  ];
  writeFileSync(
    path.join(OUT, "accuracy-worksheet.csv"),
    ["business,field,generated,source_url,verdict,note", ...result.previews.flatMap((p) => fields(p).map(([f, v]) => [p.businessName, f, v, p.website ?? p.evidence.find((e) => e.source_url)?.source_url ?? "", "", ""].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")))].join("\n"),
  );

  const byName = new Map(candidates.map((c) => [c.businessName, c]));
  writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ ranAt: new Date().toISOString(), wallMs, osm: { ms: osmMs, ...osm }, counts: result.counts, fetches: fetcher.requests, previews: result.previews.map((p) => ({ ...p, candidate: byName.get(p.businessName) })) }, null, 2));

  // Samples: the 5 most complete Sydney previews, queue ones first.
  const samples = result.previews.filter((p) => !p.skipReason && p.serviceArea.verdict === "sydney" && p.data.serviceType).sort((a, b) => Number(!!b.proposedPermission) - Number(!!a.proposedPermission) || b.confidence - a.confidence).slice(0, 5);
  samples.forEach((p, i) =>
    writeFileSync(
      path.join(OUT, "samples", `${i + 1}-${p.businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.md`),
      [
        `# ${p.businessName}`,
        "",
        `Source: ${p.source}. Category ${p.data.serviceType ? categoryLabel(p.data.serviceType) : "?"} · ${p.data.city || "area ?"} · confidence ${Math.round(p.confidence * 100)}% · service area ${p.serviceArea.verdict} (${p.serviceArea.note}) · activity ${p.activity.verdict} (${p.activity.note})`,
        "",
        `Permission: ${p.consent.status}. ${p.consent.summary}`,
        p.proposedPermission ? `Proposed (needs one admin confirmation): ${p.proposedPermission}` : "",
        `Duplicates: ${p.duplicates.map((d) => `${d.kind} "${d.label}" by ${d.matchedOn}`).join("; ") || "none"}`,
        "",
        "```json",
        JSON.stringify(p.data, null, 2),
        "```",
        "",
        `Missing: ${p.missingFields.join(", ")}. Confirm: ${p.needsConfirmation.join(", ")}.`,
        "",
        "| Field | Value | Source | Method |",
        "|---|---|---|---|",
        ...p.evidence.map((e) => `| ${e.field} | ${md(e.value)} | ${e.source_url ?? "—"} | ${e.method} |`),
        "",
        ...(p.warnings.length ? ["Warnings: " + p.warnings.join(" · "), ""] : []),
      ].join("\n"),
    ),
  );

  const perPreviewTokens = result.previews.map((p) => ({ input: 110 + Math.ceil((JSON.stringify({ n: p.businessName, c: p.category, p: p.data.city, e: p.data.eventTypes }).length + 60) / 4), output: 120 }));
  const projection = Object.keys(LLM_PRICING).map((model) => ({ model, per: perPreviewTokens.reduce((s, t) => s + llmCostCents(model, t.input, t.output), 0) / perPreviewTokens.length }));
  const n = (f: (p: ResearchPreview) => boolean) => result.previews.filter(f).length;
  writeFileSync(
    path.join(OUT, "run-numbers.json"),
    JSON.stringify(
      {
        businesses: result.previews.length,
        fromQueue: queueCandidates.length,
        newResearched: csv.candidates.length,
        wallMs,
        perBusinessMs: wallMs / result.previews.length,
        httpRequests: fetcher.requests,
        sitesRead: n((p) => p.fetches > 0 && p.evidence.some((e) => ["page_text", "html_title", "json_ld", "page_link", "html_meta"].includes(e.method))),
        skipped: result.previews.filter((p) => p.skipReason).map((p) => `${p.businessName}: ${p.skipReason}`),
        duplicates: { duplicate: n((p) => duplicateVerdict(p.duplicates) === "duplicate"), likely: n((p) => duplicateVerdict(p.duplicates) === "likely"), check: n((p) => duplicateVerdict(p.duplicates) === "check") },
        area: { sydney: n((p) => p.serviceArea.verdict === "sydney"), outside: n((p) => p.serviceArea.verdict === "outside"), unknown: n((p) => p.serviceArea.verdict === "unknown") },
        activity: { active: n((p) => p.activity.verdict === "active"), stale: n((p) => p.activity.verdict === "stale"), unknown: n((p) => p.activity.verdict === "unknown") },
        readyForClaimLinks: ready.map((p) => p.businessName),
        osm: { ms: osmMs, requests: osm.requests, candidates: osm.candidates.length, errors: osm.errors },
        costCents: result.costCents,
        llmProjectionCentsPerPreview: projection,
        samples: samples.map((p) => p.businessName),
      },
      null,
      2,
    ),
  );
  console.log(readFileSync(path.join(OUT, "run-numbers.json"), "utf8"));
});
