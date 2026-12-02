import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { it } from "vitest";
import { newInviteToken } from "@/lib/founding/tokens";
import { DEFAULT_RUN_CONFIG } from "@/lib/acquisition/discovery/engine";
import { PoliteFetcher } from "@/lib/acquisition/discovery/fetcher";
import { dbDuplicateFinder } from "@/lib/acquisition/discovery/store";
import { collectCandidates, confirmAndPrepare, importQueue, runAndSave, type CreateDraft } from "@/lib/acquisition/discovery/workflow";

// The admin side of the discovery journey, through the SAME functions the
// Vendor Acquisition server actions call (workflow.ts). The actions add only
// the admin-session (MFA) check, which a script can't pass, so it calls them
// directly with the local stack's service role. Run by
// tests/e2e/real-supabase/discovery-journey.mjs, never against production:
// it refuses any Supabase URL that isn't 127.0.0.1 / localhost.
//
// Env: QA_SUPABASE_URL, QA_SERVICE_ROLE_KEY, QA_BASE, ADMIN_ID, PROSPECT_ID,
//      PACK_CSV (path), SITE_ORIGIN, SITE_HOST, OUT (json path)

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Set ${k}.`);
  return v;
};

it("discovery journey: admin side", { timeout: 5 * 60_000 }, async () => {
  const url = env("QA_SUPABASE_URL");
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) throw new Error(`Refusing a non-local Supabase URL: ${url}`);
  const db = createClient(url, env("QA_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const admin = env("ADMIN_ID");
  const prospectId = env("PROSPECT_ID");
  const siteOrigin = env("SITE_ORIGIN");
  const siteHost = env("SITE_HOST");
  const base = env("QA_BASE").replace(/\/$/, "");
  const timings: Record<string, number> = {};
  const lap = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t = Date.now();
    try {
      return await fn();
    } finally {
      timings[name] = Date.now() - t;
    }
  };

  // 1. Discover: the recovery-pack import, check-only first, then Import.
  const pack = readFileSync(env("PACK_CSV"), "utf8");
  const check = await lap("discover_check_only_ms", () => importQueue(null, admin, pack, false, "discovery-journey.csv"));
  const imported = await lap("discover_import_ms", () => importQueue(db, admin, pack, true, "discovery-journey.csv"));
  if (imported.failed.length) throw new Error(`queue import failed: ${imported.failed[0]}`);

  // 2–3. Research the business on its "official website" and prepare the preview.
  // The fake domain is served locally: the fetcher's transport is redirected to
  // it and its DNS answer is a documentation address (203.0.113.7), so robots.txt,
  // the User-Agent, rate limiting and sanitising all run as in production.
  const fetcher = new PoliteFetcher({
    minIntervalMs: 300,
    resolveHost: async (h) => (h === siteHost ? ["203.0.113.7"] : []),
    fetchImpl: ((input: string | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      if (u.hostname !== siteHost) return Promise.reject(new Error(`blocked in test: ${u.hostname}`));
      return fetch(`${siteOrigin}${u.pathname}${u.search}`, init);
    }) as typeof fetch,
  });
  const collected = await lap("research_collect_ms", () => collectCandidates(db, "queue", { fetcher }));
  if (collected.error) throw new Error(collected.error);
  // Only this journey's business: never touch anyone else in the QA database.
  const mine = collected.candidates.filter((c) => c.prospectId === prospectId);
  if (mine.length !== 1) throw new Error(`expected our prospect in the queue, found ${mine.length}`);
  const run = await lap("research_and_prepare_ms", () =>
    runAndSave(db, admin, mine, { ...DEFAULT_RUN_CONFIG, dryRun: false, sources: ["recovery_queue", "website"], businessLimit: 1, dailyRemaining: 100 }, {
      fetcher,
      findDuplicates: dbDuplicateFinder(db),
      llmWriter: null,
    }),
  );
  if (run.error) throw new Error(run.error);
  const previewId = run.previewIds[0];
  if (!previewId) throw new Error(`no preview saved: ${JSON.stringify(run.outcomes)}`);

  // 4–5. Confirm permission and generate the claim link. createDraft does what
  // #109's adminCreateAssistedDraft does after its session check: a fresh link
  // token, prepare_assisted_draft, then the business email for verification.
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
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    if (error) return { error: error.message };
    if (input.businessEmail && typeof draftId === "string") {
      await db
        .from("vendor_listing_drafts")
        .update({ business_email: input.businessEmail, business_email_evidence_url: input.businessEmailEvidenceUrl })
        .eq("id", draftId)
        .is("claimed_at", null);
    }
    return { success: true, link: `${base}/become-a-vendor/claim/${token}` };
  };
  const prepared = await lap("confirm_and_link_ms", () => confirmAndPrepare(db, admin, [previewId], createDraft));
  const p = prepared[0];
  if (!p?.link) throw new Error(`no claim link: ${p?.error ?? "nothing returned"}`);

  writeFileSync(
    env("OUT"),
    JSON.stringify(
      {
        timings,
        check: { rows: check.rows.length, summary: check.summary, duplicates: check.duplicates, errors: check.errors },
        imported: imported.written,
        previewId,
        runId: run.runId,
        draftId: p.draftId,
        token: p.link.split("/").pop(),
        link: p.link,
        messages: p.messages,
        preview: run.result.previews[0],
        fetcherRequests: fetcher.requests,
      },
      null,
      2,
    ),
  );
});
