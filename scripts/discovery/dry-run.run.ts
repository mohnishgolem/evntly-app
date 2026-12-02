import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { categoryLabel } from "@/lib/config";
import { DEFAULT_RUN_CONFIG, runDiscovery } from "@/lib/acquisition/discovery/engine";
import { PoliteFetcher } from "@/lib/acquisition/discovery/fetcher";
import { invitationDraft } from "@/lib/acquisition/discovery/invitation";
import { DuplicateIndex, duplicateVerdict, type KnownRecord } from "@/lib/acquisition/discovery/match";
import { candidateFromProspect, candidatesFromCsv, type ProspectRow } from "@/lib/acquisition/discovery/sources";
import type { ResearchPreview } from "@/lib/acquisition/discovery/types";
import { LLM_PRICING, llmCostCents } from "@/lib/acquisition/discovery/writer";

// Discovery dry run: real websites, real (read-only) production snapshot,
// NOTHING saved to any database. Run with:
//   DRYRUN_IN=<dir with prospects.json, index.json, new-candidates.csv> \
//   DRYRUN_OUT=<output dir, outside git> OUTREACH_DIR=<outreach notes dir> \
//   npx vitest run --config scripts/discovery/vitest.config.ts
// Inputs come from SELECT-only production reads (Supabase MCP). Outputs
// contain contact details: write them only to a git-excluded folder.

const IN = process.env.DRYRUN_IN ?? "";
const OUT = process.env.DRYRUN_OUT ?? "";
const NOTES = process.env.OUTREACH_DIR ?? "";

type Index = { listings: (string | null)[][]; drafts: (string | null)[][]; waitlist: (string | null)[][]; accounts: (string | null)[][] };

function knownRecords(index: Index, prospects: ProspectRow[]): KnownRecord[] {
  return [
    ...index.listings.map(([id, name, abn, social, email, contact]) => ({
      kind: "listing" as const, id: id!, label: (name ?? "").trim(), names: [name], websites: [social], instagrams: [social], abns: [abn], emails: [email], persons: [contact],
    })),
    ...index.drafts.map(([id, name, website, ig, email]) => ({ kind: "draft" as const, id: id!, label: name ?? "", names: [name], websites: [website], instagrams: [ig], emails: [email] })),
    ...index.waitlist.map(([id, business, first, email, ig]) => ({ kind: "waitlist" as const, id: id!, label: business ?? first ?? "", names: [business], emails: [email], instagrams: [ig] })),
    ...index.accounts.map(([id, email, full]) => ({ kind: "account" as const, id: id!, label: (full ?? email ?? "").trim(), names: [full], emails: [email], persons: [full] })),
    ...prospects.map((p) => ({
      kind: "prospect" as const, id: p.id, label: p.business_name, names: [p.business_name, p.business_name.replace(/\s*\(.*\)\s*$/, "")], websites: [p.website], instagrams: [p.instagram], emails: [p.email],
      persons: [p.business_name.match(/\(([^)]+)\)/)?.[1] ?? null],
    })),
  ];
}

function outreachNotes(dir: string): { file: string; text: string }[] {
  if (!dir || !existsSync(dir)) return [];
  const out: { file: string; text: string }[] = [];
  const walk = (d: string, depth: number) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory() && depth < 1 && ["queue", "leads"].includes(f.name)) walk(p, depth + 1);
      else if (f.isFile() && /\.(md|csv)$/.test(f.name)) out.push({ file: path.relative(dir, p), text: readFileSync(p, "utf8").slice(0, 400_000) });
    }
  };
  walk(dir, 0);
  return out;
}

const contactOf = (p: ResearchPreview, c: { email?: string | null; phone?: string | null; instagram?: string | null }) => ({
  emails: [...new Set([c.email, ...p.evidence.filter((e) => e.field === "email").map((e) => e.value)].filter(Boolean))],
  phones: [...new Set([c.phone, ...p.evidence.filter((e) => e.field === "phone").map((e) => e.value)].filter(Boolean))],
  instagram: p.instagram ? `@${p.instagram}` : c.instagram ?? null,
  website: p.website,
});

function previewMarkdown(p: ResearchPreview, contact: ReturnType<typeof contactOf>) {
  const inv = invitationDraft(p);
  return [
    `# ${p.businessName}`,
    "",
    `Research preview, prepared ${new Date().toISOString().slice(0, 10)} by the discovery engine (dry run, nothing saved). Not a listing, not consent.`,
    "",
    `- Category: ${p.category ? `${categoryLabel(p.category)} (\`${p.category}\`)` : "unclear"}, classifier confidence ${Math.round(p.classification.confidence * 100)}%`,
    `- Service area: **${p.serviceArea.verdict}** (${p.serviceArea.note})`,
    `- Activity: **${p.activity.verdict}** (${p.activity.note})`,
    `- Preview confidence: ${Math.round(p.confidence * 100)}%`,
    `- Duplicates: ${p.duplicates.length ? p.duplicates.map((d) => `${d.kind} "${d.label}" by ${d.matchedOn} (${d.strength})`).join("; ") : "none"}`,
    `- Permission: **${p.consent.status}**. ${p.consent.summary}`,
    `- Eligible for review: ${p.skipReason ? `no (${p.skipReason})` : "yes"}`,
    `- Contact (public business details): ${[contact.website, contact.instagram, ...contact.emails, ...contact.phones].filter(Boolean).join(" · ") || "none on file"}`,
    "",
    "## Listing preview (ListingDraft)",
    "",
    "```json",
    JSON.stringify(p.data, null, 2),
    "```",
    "",
    `Missing (owner adds): ${p.missingFields.join(", ")}`,
    "",
    `Needs confirmation: ${p.needsConfirmation.join(", ")}`,
    "",
    `Image: category illustration \`/images/categories/${p.category ?? "none"}.webp\` (their photos and logo are never copied).`,
    "",
    "## Evidence",
    "",
    "| Field | Value | Source | Fetched | Method |",
    "|---|---|---|---|---|",
    ...p.evidence.map((e) => `| ${e.field} | ${e.value.replace(/\|/g, "/").replace(/\n/g, " ")} | ${e.source_url ?? "—"} | ${e.fetched_at.slice(0, 16)} | ${e.method} |`),
    "",
    ...(p.warnings.length ? ["## Warnings", "", ...p.warnings.map((w) => `- ${w}`), ""] : []),
    `## Invitation draft (${inv.stage === "ask_permission" ? "ask first, no link" : "with claim link"}; copy and send yourself)`,
    "",
    ...inv.messages.map((m, i) => `${i + 1}. ${m}`),
    "",
  ].join("\n");
}

it("discovery dry run", { timeout: 15 * 60_000 }, async () => {
  if (!IN || !OUT) throw new Error("Set DRYRUN_IN and DRYRUN_OUT.");
  const prospectsAll = JSON.parse(readFileSync(path.join(IN, "prospects.json"), "utf8")) as (ProspectRow & { _index_only?: boolean })[];
  const index = JSON.parse(readFileSync(path.join(IN, "index.json"), "utf8")) as Index;
  const csv = candidatesFromCsv(readFileSync(path.join(IN, "new-candidates.csv"), "utf8"));
  const existing = prospectsAll.filter((p) => !p._index_only).map(candidateFromProspect);
  const candidates = [...existing, ...csv.candidates];
  const dupIndex = new DuplicateIndex(knownRecords(index, prospectsAll));
  const notes = outreachNotes(NOTES);
  const fetcher = new PoliteFetcher();

  const started = Date.now();
  const result = await runDiscovery(candidates, { ...DEFAULT_RUN_CONFIG, businessLimit: 20, dailyRemaining: 40, spendCapCents: 0 }, {
    fetcher,
    findDuplicates: (c, exclude) => dupIndex.find(c, exclude),
    outreachNotes: notes,
    llmWriter: null,
  });
  const wallMs = Date.now() - started;

  // LLM writer projection: same prompt the adapter would send (system ~110
  // tokens + facts JSON), estimated at 4 characters per token; output capped
  // at ~70 words (~120 tokens). Prices: LLM_PRICING (Anthropic list prices).
  const SYSTEM_TOKENS = 110;
  const perPreview = result.previews.map((p) => {
    const facts = JSON.stringify({ businessName: p.businessName, category: p.category, place: p.data.city, serviceArea: p.serviceArea.verdict, eventTypes: p.data.eventTypes });
    return { input: SYSTEM_TOKENS + Math.ceil((facts.length + 20) / 4), output: 120 };
  });
  const projection = Object.keys(LLM_PRICING).map((model) => {
    const cents = perPreview.reduce((s, t) => s + llmCostCents(model, t.input, t.output), 0);
    return { model, totalCents: cents, perPreviewCents: cents / Math.max(1, perPreview.length) };
  });

  const byCandidate = new Map(candidates.map((c) => [c.businessName, c]));
  const rows = result.previews.map((p) => {
    const c = byCandidate.get(p.businessName)!;
    return { preview: p, contact: contactOf(p, c), verdict: duplicateVerdict(p.duplicates) };
  });
  const eligible = rows.filter((r) => !r.preview.skipReason);
  const samples = eligible
    .filter((r) => r.preview.serviceArea.verdict === "sydney" && r.preview.category)
    .sort((a, b) => b.preview.confidence - a.preview.confidence)
    .slice(0, 5);

  mkdirSync(path.join(OUT, "samples"), { recursive: true });
  writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ ranAt: new Date().toISOString(), wallMs, config: DEFAULT_RUN_CONFIG, counts: result.counts, fetches: fetcher.requests, rows }, null, 2));
  samples.forEach((s, i) =>
    writeFileSync(path.join(OUT, "samples", `${i + 1}-${s.preview.businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.md`), previewMarkdown(s.preview, s.contact)),
  );

  const dupRows = rows.filter((r) => r.preview.duplicates.length);
  writeFileSync(
    path.join(OUT, "duplicates.md"),
    [
      "# Duplicates found (dry run)",
      "",
      "| Business | Verdict | Matches |",
      "|---|---|---|",
      ...dupRows.map((r) => `| ${r.preview.businessName} | ${r.verdict} | ${r.preview.duplicates.map((d) => `${d.kind} "${d.label}" (${d.matchedOn}, ${d.strength}, id ${d.recordId})`).join("<br>")} |`),
      "",
      `${dupRows.length} of ${rows.length} businesses matched an existing record.`,
    ].join("\n"),
  );

  writeFileSync(
    path.join(OUT, "consent.md"),
    [
      "# Consent / permission status per business (dry run)",
      "",
      "Permission to PREPARE a claimable draft needs the owner's documented yes. A published email or public profile is never that permission.",
      "",
      "| Business | Source | Status | Can promote | What it means | Evidence |",
      "|---|---|---|---|---|---|",
      ...rows.map((r) => `| ${r.preview.businessName} | ${r.preview.source} | ${r.preview.consent.status} | ${r.preview.consent.canPromote ? "yes" : "no"} | ${r.preview.consent.summary} | ${r.preview.consent.evidence.map((e) => e.replace(/\|/g, "/")).join("<br>") || "—"} |`),
    ].join("\n"),
  );

  const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  const sitesRead = count((r) => r.preview.evidence.some((e) => e.method === "page_text" || e.method === "html_title" || e.method === "json_ld" || e.method === "page_link" || e.method === "html_meta"));
  const summary = [
    "# Discovery dry run: summary",
    "",
    `Ran ${new Date().toISOString()} on Sai's Mac. No database writes anywhere; production was read with SELECT only (Supabase MCP) into a local snapshot. Nobody was contacted.`,
    "",
    "## Numbers",
    "",
    `- Businesses: ${rows.length} (${existing.length} existing prospects from production, ${csv.candidates.length} newly researched via web search → CSV import)`,
    `- Official websites read: ${sitesRead} (robots.txt respected; ${fetcher.requests} HTTP requests incl. robots.txt; 2 s between requests per site)`,
    `- Eligible for review: ${eligible.length}; skipped: ${rows.length - eligible.length} (${rows.filter((r) => r.preview.skipReason).map((r) => `${r.preview.businessName}: ${r.preview.skipReason}`).join("; ")})`,
    `- Duplicates: ${count((r) => r.verdict === "duplicate")} certain (identity match), ${count((r) => r.verdict === "likely")} likely (name), ${count((r) => r.verdict === "check")} to check (person / similar name), ${count((r) => r.verdict === "new")} new`,
    `- Service area: ${count((r) => r.preview.serviceArea.verdict === "sydney")} Greater Sydney, ${count((r) => r.preview.serviceArea.verdict === "outside")} outside, ${count((r) => r.preview.serviceArea.verdict === "unknown")} unknown`,
    `- Activity: ${count((r) => r.preview.activity.verdict === "active")} active, ${count((r) => r.preview.activity.verdict === "stale")} stale, ${count((r) => r.preview.activity.verdict === "unknown")} unknown`,
    `- Category: ${Object.entries(rows.reduce<Record<string, number>>((a, r) => ((a[r.preview.category ?? "unclear"] = (a[r.preview.category ?? "unclear"] ?? 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    `- Permission: ${count((r) => r.preview.consent.status === "documented")} documented, ${count((r) => r.preview.consent.status === "do_not_contact")} do-not-contact, ${count((r) => r.preview.consent.status === "none")} none yet (of which ${count((r) => /interested/.test(r.preview.consent.summary))} said they're interested and need the yes confirmed and recorded)`,
    `- Can be promoted to a claim link today: ${count((r) => r.preview.consent.canPromote)} (none has documented permission to prepare a draft yet)`,
    "",
    "## Time and cost",
    "",
    `- Measured wall time: ${(wallMs / 1000).toFixed(1)} s for ${rows.length} businesses (${(wallMs / 1000 / rows.length).toFixed(1)} s each, dominated by the polite 2 s per-host spacing)`,
    `- Measured cost: $0.00 (deterministic writer, no paid APIs). Cost per prepared preview: $0.00`,
    `- Projected cost if the LLM writer were on (≈${Math.round(perPreview.reduce((s, t) => s + t.input, 0) / perPreview.length)} input + 120 output tokens per preview, list prices from platform.claude.com/docs/en/about-claude/pricing):`,
    ...projection.map((p) => `  - ${p.model}: $${(p.perPreviewCents / 100).toFixed(5)} per preview, $${(p.totalCents / 100).toFixed(4)} for this run, $${((p.perPreviewCents * 1000) / 100).toFixed(2)} per 1,000 previews`),
    "",
    "## Files",
    "",
    "- `samples/`: 5 generated listing previews with per-field evidence and the invitation draft",
    "- `duplicates.md`: every duplicate match",
    "- `consent.md`: permission status and evidence per business",
    "- `results.json`: everything, including public contact details",
    "",
    ...(csv.errors.length ? ["## CSV notes", "", ...csv.errors.map((e) => `- ${e}`)] : []),
  ].join("\n");
  writeFileSync(path.join(OUT, "README.md"), summary);
  console.log(summary);
});
