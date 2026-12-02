import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { it } from "vitest";
import { newInviteToken } from "@/lib/founding/tokens";
import { DEFAULT_RUN_CONFIG } from "@/lib/acquisition/discovery/engine";
import { PoliteFetcher } from "@/lib/acquisition/discovery/fetcher";
import { dbDuplicateFinder } from "@/lib/acquisition/discovery/store";
import { collectCandidates, confirmAndPrepare, importQueue, runAndSave, type CreateDraft } from "@/lib/acquisition/discovery/workflow";

// Phase 4c admin side on HOSTED STAGING: a recovery pack with research columns
// → queue → research preview → confirm → claim link, through the same
// workflow functions the Vendor Acquisition actions call (minus their MFA
// session check). Instagram-only vendor: no website is fetched. Refuses any
// Supabase URL other than the staging project.
// Run by tests/e2e/real-supabase/research-prep-hosted.mjs.
// Env: QA_SUPABASE_URL, QA_SERVICE_ROLE_KEY, QA_BASE, ADMIN_ID, PROSPECT_ID, PACK_CSV, OUT

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Set ${k}.`);
  return v;
};

it("research prep: admin side on staging", { timeout: 5 * 60_000 }, async () => {
  const url = env("QA_SUPABASE_URL");
  if (url.replace(/\/$/, "") !== "https://ksrsjavkfulhznjhexqj.supabase.co") throw new Error(`Staging only, got ${url}`);
  const db = createClient(url, env("QA_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const admin = env("ADMIN_ID");
  const prospectId = env("PROSPECT_ID");
  const base = env("QA_BASE").replace(/\/$/, "");
  const t0 = Date.now();

  const pack = readFileSync(env("PACK_CSV"), "utf8");
  const check = await importQueue(null, admin, pack, false, "research-prep-hosted.csv");
  const imported = await importQueue(db, admin, pack, true, "research-prep-hosted.csv");
  if (imported.failed.length) throw new Error(`queue import failed: ${imported.failed[0]}`);
  const { data: stored } = await db.from("vendor_recovery_queue").select("id, research").eq("prospect_id", prospectId).single();

  // No website: every fetch is refused, so the preview rests on the research notes.
  const fetcher = new PoliteFetcher({ resolveHost: async () => [], fetchImpl: (() => Promise.reject(new Error("no fetch in this test"))) as typeof fetch });
  const collected = await collectCandidates(db, "queue", { fetcher });
  if (collected.error) throw new Error(collected.error);
  const mine = collected.candidates.filter((c) => c.prospectId === prospectId);
  if (mine.length !== 1) throw new Error(`expected our prospect in the queue, found ${mine.length}`);
  const run = await runAndSave(db, admin, mine, { ...DEFAULT_RUN_CONFIG, dryRun: false, sources: ["recovery_queue"], businessLimit: 1, dailyRemaining: 100 }, {
    fetcher,
    findDuplicates: dbDuplicateFinder(db),
    llmWriter: null,
  });
  if (run.error) throw new Error(run.error);
  const previewId = run.previewIds[0];
  if (!previewId) throw new Error(`no preview saved: ${JSON.stringify(run.outcomes)}`);
  const { data: savedPreview } = await db.from("vendor_research_previews").select("data, evidence").eq("id", previewId).single();

  const createDraft: CreateDraft = async (input) => {
    const { token, hash } = newInviteToken();
    const { data: draftId, error } = await db.rpc("prepare_assisted_draft", {
      p_token_hash: hash,
      p_data: input.draft,
      p_email: input.email || null,
      p_email_source: input.email ? (input.emailSource ?? null) : null,
      p_prospect_id: input.prospectId || null,
      p_created_by: admin,
      p_permission_note: input.permissionNote,
      p_permission_at: new Date(input.permissionDate).toISOString(),
      p_expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    });
    if (error) return { error: error.message };
    return { success: true, link: `${base}/become-a-vendor/claim/${token}`, draftId: draftId as string };
  };
  const prepared = await confirmAndPrepare(db, admin, [previewId], createDraft);
  const p = prepared[0];
  if (!p?.link) throw new Error(`no claim link: ${p?.error ?? "nothing returned"}`);

  writeFileSync(
    env("OUT"),
    JSON.stringify({ ms: Date.now() - t0, checkErrors: check.errors, imported: imported.written, storedResearch: stored?.research ?? null, previewId, savedPreview, draftId: p.draftId, link: p.link, messages: p.messages }, null, 2),
  );
});
