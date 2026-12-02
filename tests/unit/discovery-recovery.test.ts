import { describe, expect, it } from "vitest";
import { consentStatus } from "@/lib/acquisition/discovery/consent";
import { DEFAULT_RUN_CONFIG, runDiscovery } from "@/lib/acquisition/discovery/engine";
import { candidatesFromDirectoryHtml, candidatesFromOverpass, osmCandidates, overpassQuery } from "@/lib/acquisition/discovery/free-sources";
import { DuplicateIndex } from "@/lib/acquisition/discovery/match";
import { candidateFromQueue, packCategory, packEmail, packLinks, parseRecoveryPack, queueSummary } from "@/lib/acquisition/discovery/recovery";

// Fictional rows in the recovery pack's real column layout.
const HEADER =
  "order,section,business,prospect_id,permission_class,evidence,flag,next_action,earliest_send,channel,path,category_id,listing_name,suburb,events,instagram_website,owner_words,note,sai_minutes,message_1,message_2,message_3,status";
const PACK = [
  HEADER,
  `3,1. Closest to live,Petal Lane (Jo Example),11111111-1111-4111-8111-111111111111,B,"IG: ""interested""",,Ask,Wed 2 Dec,IG,needs #109 (no email on file),florist,Petal Lane,Parramatta,Wedding,@petal.lane · petallane.example,,,4,Hi,,,awaiting_approval`,
  `1,1. Closest to live,Glow Bridal (Sam Sample),22222222-2222-4222-8222-222222222222,A1,"IG, 25 Nov: ""Yes, would love that!"" to our offer to set it up",,Prepare,Wed 2 Dec,IG,live email-matched draft: info@glowbridal.example,makeup_artist,Glow Bridal,Penrith,"Wedding, Engagement",@glow.bridal · glowbridal.example,,,6,"Hi, you said yes, so I've started a draft.","Here it is: [CLAIM LINK]","No payment, ever.",awaiting_approval`,
  `9,1. Closest to live,Robin Sample (Sample Studio),,-,,,Final email,Tue 1 Dec,email,account exists,blank (ask),,,,,,,2,,,,awaiting_approval`,
  `36,7. Hold: at the limit,DJ Sample (approved: 3 photos),,-,,,Wait,,,existing listing,dj (unverified),,,,,,,1,,,,no message`,
  `40,8. Done: already live,Live Co,33333333-3333-4333-8333-333333333333,A1,"said yes",,Mark registered,,,no draft needed,photographer,,,,,,,0,,,,no message`,
  `41,4. Replied,Petal Lane again,11111111-1111-4111-8111-111111111111,B,,,,,,,,,,,,,,,,,,`,
].join("\n");

describe("recovery pack import", () => {
  it("parses, deduplicates and puts people who agreed to assisted onboarding first", () => {
    const { rows, duplicates, errors } = parseRecoveryPack(PACK);
    expect(errors).toEqual([]);
    expect(duplicates).toEqual([expect.stringMatching(/Petal Lane again.*repeats/)]);
    expect(rows.map((r) => r.business_name)).toEqual(["Glow Bridal (Sam Sample)", "Live Co", "Petal Lane (Jo Example)", "Robin Sample (Sample Studio)", "DJ Sample (approved: 3 photos)"]);
    const [glow] = rows;
    expect(glow).toMatchObject({
      permission_class: "A1",
      kind: "interested_prospect",
      dedupe_key: "prospect:22222222-2222-4222-8222-222222222222",
      category: "makeup_artist",
      event_types: ["Wedding", "Engagement"],
      owner_email: "info@glowbridal.example",
      owner_email_source: "published",
      status: "open",
    });
    expect(glow.messages).toHaveLength(3);
    expect(rows.find((r) => r.business_name.startsWith("Robin"))).toMatchObject({ kind: "account_no_listing", category: null, dedupe_key: "account:robin sample" });
    expect(rows.find((r) => r.business_name.startsWith("DJ"))).toMatchObject({ kind: "incomplete_listing", status: "held", category: "dj" });
    expect(rows.find((r) => r.business_name === "Live Co")?.status).toBe("done");
    expect(queueSummary(rows).byClass).toEqual({ A1: 2, B: 1, "-": 2 });
  });

  it("reads categories, links and emails the way the pack writes them", () => {
    expect(packCategory("photographer (also video)")).toBe("photographer");
    expect(packCategory("caterer (ask before moving to cakes_desserts)")).toBe("caterer");
    expect(packCategory("blank (ask)")).toBeNull();
    expect(packLinks("@petal.lane · petallane.example")).toEqual({ instagram: "petal.lane", website: "petallane.example" });
    expect(packLinks("Samplestudioau · Samplestudio.com.au")).toEqual({ instagram: "samplestudioau", website: "Samplestudio.com.au" });
    expect(packLinks("@x · facebook.com/x")).toEqual({ instagram: "x", website: null });
    expect(packEmail("with a yes: live email-matched draft on admin@x.example (ask)")).toEqual({ email: "admin@x.example", source: "published" });
    expect(packEmail("needs #109 (no email on file)")).toBeNull();
    expect(packEmail("account exists. With a yes: live email-matched draft on mc@sample.example")).toEqual({ email: "mc@sample.example", source: "owner_provided" });
  });

  it("proposes permission only for an explicit yes to a prepared draft (A1), never grants it", () => {
    const { rows } = parseRecoveryPack(PACK);
    const a1 = candidateFromQueue({ ...rows[0], id: "q1" })!;
    expect(a1).toMatchObject({ source: "recovery_queue", queueId: "q1", businessName: "Glow Bridal", personName: "Sam Sample", proposedPermission: expect.stringMatching(/would love that/) });
    const b = candidateFromQueue(rows.find((r) => r.permission_class === "B")!)!;
    expect(b.proposedPermission).toBeNull();
    expect(candidateFromQueue(rows.find((r) => r.status === "done")!)).toBeNull();
    expect(candidateFromQueue(rows.find((r) => r.kind === "account_no_listing")!)).toBeNull();
    const c = consentStatus(a1);
    expect(c).toMatchObject({ status: "none", canPromote: false });
    expect(c.summary).toMatch(/Confirm it/);
    expect(consentStatus({ ...a1, prospect: { stage: "interested", consent_basis: "none", consent_note: null, do_not_contact: true, replied_at: null } }).status).toBe("do_not_contact");
  });

  it("carries the owner's events and the proposed permission into the preview", async () => {
    const { rows } = parseRecoveryPack(PACK);
    const r = await runDiscovery([candidateFromQueue(rows[0])!], { ...DEFAULT_RUN_CONFIG, sources: ["recovery_queue", "website"], fetchWebsites: false }, {
      fetcher: { get: async () => ({ ok: false as const, url: "", reason: "http" as const, fetchedAt: "" }) },
      findDuplicates: (c) => new DuplicateIndex([]).find(c),
    });
    const p = r.previews[0];
    expect(p.data.eventTypes).toEqual(["Wedding", "Engagement"]);
    expect(p.data.serviceType).toBe("makeup_artist");
    expect(p.data.city).toBe("Penrith");
    expect(p.proposedPermission).toMatch(/would love that/);
    expect(p.ownerEmail).toBe("info@glowbridal.example");
    expect(p.packMessages[1]).toContain("[CLAIM LINK]");
    expect(p.evidence.some((e) => e.method === "recovery_pack" && e.field === "eventTypes")).toBe(true);
  });
});

describe("free discovery sources", () => {
  it("builds a Greater Sydney Overpass query for places with a website", () => {
    const q = overpassQuery("florist")!;
    expect(q).toContain('node["shop"="florist"]["website"](-34.33,150.5,-33.42,151.36);');
    expect(q).toContain("out tags center 40;");
    expect(overpassQuery("photographer")).toBeNull();
  });

  it("turns OSM elements into candidates with attribution, skipping socials and repeats", async () => {
    const json = {
      elements: [
        { type: "node", id: 1, tags: { name: "Fern Florals", shop: "florist", website: "fernflorals.example", "addr:suburb": "Penrith" } },
        { type: "way", id: 2, tags: { name: "Fern Florals (2nd shop)", website: "https://www.fernflorals.example/shop2" } },
        { type: "node", id: 3, tags: { name: "Social only", website: "https://facebook.com/x" } },
        { type: "node", id: 4, tags: { website: "noname.example" } },
      ],
    };
    const c = candidatesFromOverpass(json, "florist");
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ source: "osm", businessName: "Fern Florals", website: "https://fernflorals.example", suburb: "Penrith", sourceUrl: "https://www.openstreetmap.org/node/1" });
    expect(c[0].notes).toMatch(/OpenStreetMap contributors/);
    const calls: string[] = [];
    const res = await osmCandidates({ get: async (u: string, o?: { json?: boolean }) => (calls.push(`${o?.json}:${u.slice(0, 40)}`), { ok: true as const, url: u, status: 200, body: JSON.stringify(json), fetchedAt: "", fromCache: false }) }, ["florist", "photographer"], { endpoint: "https://overpass.example/api/interpreter" });
    expect(res.requests).toBe(1);
    expect(calls[0]).toMatch(/^true:https:\/\/overpass\.example/);
    const down = await osmCandidates({ get: async (u: string) => ({ ok: false as const, url: u, reason: "timeout" as const, fetchedAt: "" }) }, ["florist"]);
    expect(down.errors).toEqual(["OpenStreetMap (florist): timeout"]);
  });

  it("reads business sites off a directory page, not socials or the directory itself", () => {
    const html = `<a href="https://www.petal.example/">Petal Celebrancy</a><a href="/about">About us</a>
      <a href="https://facebook.com/x">Facebook</a><a href="https://dir.example/member/2">Member</a>
      <a href="https://vows.example/contact">Vows by Sam</a><a href="https://vows.example/">Vows by Sam</a><a href="https://other.example">Visit website</a>`;
    const c = candidatesFromDirectoryHtml(html, "https://dir.example/members", "celebrant");
    expect(c.map((x) => [x.businessName, x.website])).toEqual([
      ["Petal Celebrancy", "https://www.petal.example/"],
      ["Vows by Sam", "https://vows.example/"],
    ]);
    expect(c[0]).toMatchObject({ source: "directory", categoryHint: "celebrant", sourceUrl: "https://dir.example/members" });
  });
});

describe("hand-check fixes (dry run 2)", () => {
  it("doesn't read 'celebrate', 'bridal parties', 'your engagement' or an Acknowledgement of Country as event types", async () => {
    const { extractFacts } = await import("@/lib/acquisition/discovery/extract");
    const { sanitizeHtml } = await import("@/lib/acquisition/discovery/sanitize");
    const facts = (html: string) => extractFacts([sanitizeHtml(html, "https://x.example/")], () => "").eventTypes;
    expect(facts("<p>Looks that celebrate your natural beauty, for brides and bridal parties.</p>")).toEqual(["Wedding"]);
    expect(facts("<p>Congratulations on your engagement! Weddings that don't suck.</p>")).toEqual(["Wedding"]);
    expect(facts("<p>We acknowledge the continuation of cultural, spiritual and educational practices. Weddings.</p>")).toEqual(["Wedding"]);
    expect(facts("<p>Birthday Parties, Engagement Parties, Christenings, Henna nights</p>")).toEqual(["Birthday", "Engagement", "Cultural", "Party"]);
  });

  it("takes the suburb from a street address on their own site", async () => {
    const { extractFacts } = await import("@/lib/acquisition/discovery/extract");
    const { sanitizeHtml } = await import("@/lib/acquisition/discovery/sanitize");
    const f = extractFacts([sanitizeHtml("<p>Contact Us 41B Yobarnie Avenue, North Richmond NSW 2754</p>", "https://x.example/")], () => "");
    expect(f.addressSuburb).toBe("North Richmond");
  });
});

describe("business email for verification (20261205)", () => {
  it("takes only an email on the official site whose domain is the site's", async () => {
    const { officialBusinessEmail } = await import("@/lib/acquisition/discovery/engine");
    const ev = (value: string, source_url: string, method: "page_link" | "page_text" | "csv_import" = "page_link") => ({ field: "email", value, source_url, fetched_at: "", method });
    const site = "https://www.petal.example/";
    expect(officialBusinessEmail([ev("hi@gmail.com", "https://petal.example/contact"), ev("Bookings@Petal.example", "https://petal.example/contact")], site)).toEqual({ email: "bookings@petal.example", url: "https://petal.example/contact" });
    expect(officialBusinessEmail([ev("hi@petal.example", "https://directory.example/petal")], site)).toBeNull(); // not on their site
    expect(officialBusinessEmail([ev("hi@other.example", "https://petal.example/")], site)).toBeNull(); // another domain
    expect(officialBusinessEmail([ev("hi@petal.example", "https://petal.example/", "csv_import")], site)).toBeNull(); // not read from the page
    expect(officialBusinessEmail([ev("hi@mail.petal.example", "https://petal.example/")], site)?.email).toBe("hi@mail.petal.example");
    expect(officialBusinessEmail([ev("hi@petal.example", "https://petal.example/")], null)).toBeNull();
  });
});
