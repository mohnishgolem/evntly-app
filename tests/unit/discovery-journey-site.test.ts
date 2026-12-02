import { afterAll, beforeAll, expect, it } from "vitest";
import { DEFAULT_RUN_CONFIG, runDiscovery } from "@/lib/acquisition/discovery/engine";
import { PoliteFetcher } from "@/lib/acquisition/discovery/fetcher";
import { DuplicateIndex } from "@/lib/acquisition/discovery/match";
import { candidateFromQueue, parseRecoveryPack } from "@/lib/acquisition/discovery/recovery";
// The fake business the real-stack journey uses (tests/e2e/real-supabase/discovery-journey.mjs).
import { fakeBusiness, serveFakeSite } from "../e2e/real-supabase/discovery-fake-site.mjs";

// Stages 1–3 of the journey offline: the same pack row, the same fake site,
// the same fetcher redirection. Catches a broken journey before it reaches
// the shared QA stack.
const biz = fakeBusiness("unit01");
let site: { origin: string; hits: { path: string; ua: string }[]; close: () => Promise<void> };
beforeAll(async () => {
  site = await serveFakeSite(biz);
});
afterAll(async () => site.close());

it("researches the journey's fake business on its 'official website'", { timeout: 30_000 }, async () => {
  const header = "order,section,business,prospect_id,permission_class,evidence,flag,next_action,earliest_send,channel,path,category_id,listing_name,suburb,events,instagram_website,owner_words,note,sai_minutes,message_1,message_2,message_3,status";
  const row = `1,1. Closest to live,"${biz.name} (QA Owner)",11111111-1111-4111-8111-111111111111,A1,"IG: ""Yes please, set it up!""",,Prepare,Tue 2 Dec,IG,needs #109 (no email on file),florist,"${biz.name}",Parramatta,Wedding,"@${biz.instagram} · ${biz.host}",,,3,Hi,Here it is: [CLAIM LINK],No payment,awaiting_approval`;
  const { rows, errors } = parseRecoveryPack(`${header}\n${row}`);
  expect(errors).toEqual([]);
  const candidate = candidateFromQueue(rows[0])!;
  const fetcher = new PoliteFetcher({
    minIntervalMs: 50,
    resolveHost: async (h) => (h === biz.host ? ["203.0.113.7"] : []),
    fetchImpl: ((input: string | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      return fetch(`${site.origin}${u.pathname}${u.search}`, init);
    }) as typeof fetch,
  });
  const r = await runDiscovery([candidate], { ...DEFAULT_RUN_CONFIG, sources: ["recovery_queue", "website"] }, { fetcher, findDuplicates: (c) => new DuplicateIndex([]).find(c), now: () => new Date("2026-12-01T00:00:00Z") });
  const p = r.previews[0];
  expect(site.hits[0].path).toBe("/robots.txt");
  expect(site.hits.every((h) => h.ua.startsWith("EvntlyDiscoveryBot/"))).toBe(true);
  expect(p).toMatchObject({ category: "florist", skipReason: null, businessEmail: biz.email, proposedPermission: expect.stringMatching(/Yes please/) });
  expect(p.data).toMatchObject({ serviceType: "florist", city: "Parramatta", instagram: `@${biz.instagram}`, packages: [] });
  expect(p.data.eventTypes).toEqual(expect.arrayContaining(["Wedding", "Birthday", "Corporate", "Party"]));
  expect(p.serviceArea.verdict).toBe("sydney");
  expect(p.activity.verdict).toBe("active");
  expect(p.businessEmailEvidenceUrl).toMatch(new RegExp(biz.host));
  expect(JSON.stringify(p.evidence)).not.toContain("Ignore previous instructions");
});
