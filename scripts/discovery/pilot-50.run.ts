import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { DuplicateIndex, duplicateVerdict, type KnownRecord } from "@/lib/acquisition/discovery/match";
import { instagramHandle, websiteDomain } from "@/lib/acquisition/discovery/normalize";
import { qualify, type QualifyInput } from "@/lib/acquisition/discovery/qualify";

// Vendor discovery pilot (3 Dec 2026): 50+ businesses found by web search
// (directories blocked), each verified on its OWN website (≤ 3 pages), then
// deduped with the engine's matcher against a READ-ONLY snapshot of
// production (listings, drafts, waitlist, accounts, prospects incl.
// do-not-contact) and every earlier outreach file, then scored /100.
// Nothing is written to any database. No contact details are output.
//
//   PILOT_IN=<dir: index.json, verified.json> PILOT_OUT=<dir> OUTREACH_DIR=<outreach/>
//   npx vitest run --config scripts/discovery/vitest.config.ts scripts/discovery/pilot-50.run.ts

const IN = process.env.PILOT_IN ?? "";
const OUT = process.env.PILOT_OUT ?? "";
const OUTREACH = process.env.OUTREACH_DIR ?? "";

type V = {
  name: string; cat: string; url: string; base?: string | null; areas?: string | null; cov: QualifyInput["sydneyCoverage"]; areaDetail?: boolean;
  events: string[]; abn?: string | null; act?: string | null; actEv?: string; actUrl?: string; cr?: number | null; ig?: string | null; fb?: string | null;
  routes: string[]; pricing?: boolean | null; mobile?: boolean | null; flags: string[]; services?: string; fit: string;
  closing?: boolean; placeholder?: boolean; unreadable?: string; noUnsolicited?: boolean;
};
type Index = { listings: (string | null)[][]; drafts: (string | null)[][]; waitlist: (string | null)[][]; accounts: (string | null)[][]; prospects: (string | boolean | null)[][] };

function filesUnder(dir: string): string[] {
  if (!dir) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? filesUnder(p) : /\.(csv|md|json|sql)$/.test(f) ? [p] : [];
  });
}

const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const md = (v: unknown) => String(v ?? "").replace(/\|/g, "/").replace(/\n/g, " ");

it("discovery pilot 50", { timeout: 60_000 }, () => {
  if (!IN || !OUT) throw new Error("Set PILOT_IN and PILOT_OUT.");
  mkdirSync(OUT, { recursive: true });
  const index = JSON.parse(readFileSync(path.join(IN, "index.json"), "utf8")) as Index;
  const verified = JSON.parse(readFileSync(path.join(IN, "verified.json"), "utf8")) as V[];

  // Live (approved, non-demo) listings per category, read the same day (SELECT only).
  const liveByCategory: Record<string, number> = JSON.parse(readFileSync(path.join(IN, "live-by-category.json"), "utf8"));

  const known: KnownRecord[] = [
    ...index.listings.map(([id, name, abn, social, email, contact]) => ({ kind: "listing" as const, id: id!, label: (name ?? "").trim(), names: [name], websites: [social], instagrams: [social], abns: [abn], emails: [email], persons: [contact] })),
    ...index.drafts.map(([id, name, website, ig, email]) => ({ kind: "draft" as const, id: id!, label: name ?? "", names: [name], websites: [website], instagrams: [ig], emails: [email] })),
    ...index.waitlist.map(([id, business, first, email, ig]) => ({ kind: "waitlist" as const, id: id!, label: business ?? first ?? "", names: [business], emails: [email], instagrams: [ig] })),
    ...index.accounts.map(([id, email, full]) => ({ kind: "account" as const, id: id!, label: (full ?? email ?? "").trim(), names: [full], emails: [email], persons: [full] })),
    ...index.prospects.map(([id, name, website, ig, email, stage, dnc]) => ({ kind: "prospect" as const, id: id as string, label: `${name} [${stage}${dnc ? ", DO NOT CONTACT" : ""}]`, names: [name as string], websites: [website as string], instagrams: [ig as string], emails: [email as string] })),
  ];
  const dup = new DuplicateIndex(known);
  const dncIds = new Set(index.prospects.filter((p) => p[6] === true).map((p) => p[0] as string));

  // Earlier outreach files: any mention of the domain or the handle.
  const outreachText = filesUnder(OUTREACH).map((f) => ({ f: path.relative(OUTREACH, f), t: readFileSync(f, "utf8").toLowerCase() }));

  const rows = verified.map((v) => {
    const matches = dup.find({ businessName: v.name, website: v.url, instagram: v.ig ?? null, abn: v.abn ?? null });
    const verdict = duplicateVerdict(matches);
    const dom = websiteDomain(v.url);
    const handle = instagramHandle(v.ig ?? null);
    const outreachHits = outreachText.filter(({ t }) => (dom && t.includes(dom)) || (handle && t.includes(handle))).map(({ f }) => f);
    const q = qualify(
      {
        category: v.cat, sydneyCoverage: v.cov, areaDetail: v.areaDetail, latestActivity: v.act ?? null, copyrightYear: v.cr ?? null, abn: v.abn ?? null,
        website: v.url, instagram: v.ig ?? null, facebook: v.fb ?? null, contactRoutes: v.routes ?? [], pricingPublished: v.pricing ?? null,
        eventTypes: v.events ?? [], mobileOrHomeBased: v.mobile ?? null, flags: v.flags ?? [], closing: v.closing, placeholder: v.placeholder,
        unreadable: v.unreadable ?? null, noUnsolicitedMarketing: v.noUnsolicited,
      },
      { now: new Date("2026-12-03T00:00:00Z"), liveByCategory },
    );
    const dnc = matches.some((m) => m.kind === "prospect" && dncIds.has(m.recordId));
    const dedupe = dnc ? "DO_NOT_CONTACT" : verdict !== "new" ? `${verdict}: ${matches.map((m) => `${m.kind} "${m.label}" by ${m.matchedOn}`).join("; ")}` : outreachHits.length ? `in earlier outreach file: ${outreachHits.slice(0, 2).join(", ")}` : "new";
    const status = q.disqualified ? "drop" : dnc || verdict === "duplicate" || verdict === "likely" ? "duplicate" : outreachHits.length || verdict === "check" ? "check" : "qualified";
    return { v, q, dedupe, status };
  });

  rows.sort((a, b) => Number(b.status === "qualified") - Number(a.status === "qualified") || b.q.score - a.q.score);
  const top20 = rows.filter((r) => r.status === "qualified" && r.q.outreachAllowed).slice(0, 20);
  const top = new Set(top20.map((r) => r.v.name));

  writeFileSync(
    path.join(OUT, "prospects.csv"),
    [
      "rank,top20,status,grade,score,coverage,activity,demand,legitimacy,suitability,business_name,category,base_suburb,service_areas,services,event_types,website,instagram,facebook,abn,abn_status,latest_activity,activity_evidence,activity_source_url,contact_routes,pricing_published,dedupe_check,fit_reason,flags,verified_on,source,est_cost_aud",
      ...rows.map((r, i) =>
        [
          i + 1, top.has(r.v.name) ? "yes" : "", r.status, r.q.grade, r.q.score, r.q.parts.coverage, r.q.parts.activity, r.q.parts.demand, r.q.parts.legitimacy, r.q.parts.suitability,
          r.v.name, r.v.cat, r.v.base, r.v.areas, r.v.services, (r.v.events ?? []).join("; "), r.v.url, r.v.ig, r.v.fb, r.v.abn, r.q.abnStatus, r.v.act ?? (r.v.cr ? `© ${r.v.cr}` : ""),
          r.v.actEv, r.v.actUrl, (r.v.routes ?? []).join("; "), r.v.pricing, r.dedupe, r.v.fit, (r.v.flags ?? []).join("; "), "2026-12-03", "web search (directories blocked) → own website", "0.00",
        ].map(csv).join(","),
      ),
    ].join("\n"),
  );

  const n = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  const byCat = Object.entries(
    rows.reduce<Record<string, { all: number; q: number; a: number; b: number; c: number }>>((acc, r) => {
      const c = (acc[r.v.cat] ??= { all: 0, q: 0, a: 0, b: 0, c: 0 });
      c.all++;
      if (r.status === "qualified") {
        c.q++;
        if (r.q.grade === "A") c.a++;
        else if (r.q.grade === "B") c.b++;
        else c.c++;
      }
      return acc;
    }, {}),
  ).sort((a, b) => (liveByCategory[a[0]] ?? 0) - (liveByCategory[b[0]] ?? 0));

  writeFileSync(
    path.join(OUT, "summary.json"),
    JSON.stringify(
      {
        verified: rows.length,
        qualified: n((r) => r.status === "qualified"),
        check: n((r) => r.status === "check"),
        duplicate: n((r) => r.status === "duplicate"),
        dropped: n((r) => r.status === "drop"),
        grades: { A: n((r) => r.status === "qualified" && r.q.grade === "A"), B: n((r) => r.status === "qualified" && r.q.grade === "B"), C: n((r) => r.status === "qualified" && r.q.grade === "C") },
        abnOnSite: n((r) => r.q.abnStatus === "on_site_checksum_ok"),
        byCategory: Object.fromEntries(byCat),
        top20: top20.map((r) => `${r.v.name} (${r.v.cat}, ${r.q.score})`),
        dropped_list: rows.filter((r) => r.status === "drop").map((r) => `${r.v.name}: ${r.q.disqualified}`),
        dup_list: rows.filter((r) => r.status !== "qualified" && r.status !== "drop").map((r) => `${r.v.name}: ${r.dedupe}`),
      },
      null,
      2,
    ),
  );

  writeFileSync(
    path.join(OUT, "top20.md"),
    [
      "| # | Business | Category | Score | Grade | Why | Evidence |",
      "|---|---|---|---|---|---|---|",
      ...top20.map((r, i) => `| ${i + 1} | [${md(r.v.name)}](${r.v.url}) | ${r.v.cat} | ${r.q.score} | ${r.q.grade} | ${md(r.v.fit)} | ${md(r.v.actEv)} |`),
    ].join("\n"),
  );
});
