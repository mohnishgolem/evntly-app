import { describe, expect, it } from "vitest";
import { REQUIRED_MIGRATIONS, missingMigrations, runGate, shouldEnforce } from "../../scripts/release/check-db-ready.mjs";

const all = Object.fromEntries((REQUIRED_MIGRATIONS as string[]).map((m) => [m, true]));
const env: Record<string, string> = { VERCEL_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://db.example", NEXT_PUBLIC_SUPABASE_ANON_KEY: "public-key" };
const quiet = { log: () => {}, error: () => {} };
const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

type Env = Parameters<typeof runGate>[0];
const asEnv = (e: Record<string, string>) => e as unknown as Env;

describe("deploy gate: no app version before its migrations", () => {
  it("enforced on production builds (merges to main) and with RELEASE_GATE=on; off switch for emergencies", () => {
    expect(shouldEnforce({ VERCEL_ENV: "production" })).toBe(true);
    expect(shouldEnforce({ VERCEL_ENV: "preview" })).toBe(false);
    expect(shouldEnforce({})).toBe(false);
    expect(shouldEnforce({ RELEASE_GATE: "on" })).toBe(true);
    expect(shouldEnforce({ VERCEL_ENV: "production", RELEASE_GATE: "off" })).toBe(false);
  });
  it("all release migrations must be confirmed true", () => {
    expect(REQUIRED_MIGRATIONS).toHaveLength(10); // the release's 7 + #110's + claim-first + draft-first
    expect(missingMigrations(all)).toEqual([]);
    expect(missingMigrations({ ...all, "20261202100000_claim_funnel_events": false })).toEqual(["20261202100000_claim_funnel_events"]);
    expect(missingMigrations({ ...all, "20261207090000_category_photo_minimum": "true" })).toHaveLength(1); // only a real true counts
    expect(missingMigrations(null)).toHaveLength(10);
  });
  it("passes when the database is ready", async () => {
    expect(await runGate(asEnv(env), reply(200, all), quiet)).toBe(0);
  });
  it("blocks the build when the readiness function is missing or a migration is missing", async () => {
    expect(await runGate(asEnv(env), reply(404, { code: "PGRST202" }), quiet)).toBe(1);
    expect(await runGate(asEnv(env), reply(200, { ...all, "20261206090000_quote_profile": false }), quiet)).toBe(1);
  });
  it("blocks the build without database settings", async () => {
    expect(await runGate(asEnv({ VERCEL_ENV: "production" }), reply(200, all), quiet)).toBe(1);
  });
  it("skips preview builds without calling the database", async () => {
    let called = false;
    expect(await runGate(asEnv({ VERCEL_ENV: "preview" }), async () => ((called = true), new Response("{}")), quiet)).toBe(0);
    expect(called).toBe(false);
  });
});
