import { beforeEach, describe, expect, it, vi } from "vitest";

// Founding funnel events: what the browser may report through /api/track,
// and what reaches the funnel_events table (source from the cookie, no
// personal data).
const inserts: Record<string, unknown>[] = [];
let sourceCookie: string | undefined = "meta_ads";
let campaignCookie: string | undefined;
let visitorCookie: string | undefined;
let draftCookie: string | undefined;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        inserts.push({ table, ...row });
        return { error: null };
      },
    }),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value =
        name === "evntly_fv_src"
          ? sourceCookie
          : name === "evntly_fv_cmp"
            ? campaignCookie
            : name === "evntly_vid"
              ? visitorCookie
              : name === "evntly_vdraft"
                ? draftCookie
                : undefined;
      return value ? { value } : undefined;
    },
  }),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), clientIpFrom: () => "1.2.3.4" }));

process.env.CLAIM_FUNNEL_EVENTS = "on";
const { POST } = await import("@/app/api/track/route");
const { recordFunnelEvent } = await import("@/lib/funnel-events");
const { NextRequest } = await import("next/server");

const post = (body: unknown) =>
  POST(new NextRequest("https://evntlyapp.com/api/track", { method: "POST", body: JSON.stringify(body), headers: { origin: "https://evntlyapp.com" } }));

beforeEach(() => {
  inserts.length = 0;
  sourceCookie = "meta_ads";
  campaignCookie = undefined;
  visitorCookie = undefined;
  draftCookie = undefined;
});

describe("/api/track funnel events", () => {
  it("records a claim click with the source from the cookie", async () => {
    expect((await post({ event: "claim_click", visitorId: "visitor-abc-123" })).status).toBe(204);
    expect(inserts).toEqual([{ table: "funnel_events", event: "claim_click", source: "meta_ads", detail: null, visitor_id: "visitor-abc-123" }]);
  });

  it("records a sign-up attempt without a source when there's no founding cookie", async () => {
    sourceCookie = undefined;
    await post({ event: "signup_attempt", visitorId: "visitor-abc-123" });
    expect(inserts).toEqual([{ table: "funnel_events", event: "signup_attempt", source: null, detail: null, visitor_id: "visitor-abc-123" }]);
  });

  it("ignores server-only events, unknown events and bad visitor ids", async () => {
    await post({ event: "account_created", visitorId: "visitor-abc-123" });
    await post({ event: "signup_error", visitorId: "visitor-abc-123", detail: "x" });
    await post({ event: "purchase", visitorId: "visitor-abc-123" });
    await post({ event: "claim_click", visitorId: "x" });
    await post({ event: "claim_click", visitorId: "someone@example.com" });
    expect(inserts).toEqual([]);
  });

  it("ignores a cookie that isn't a known founding source", async () => {
    sourceCookie = "evil<script>";
    await post({ event: "claim_click", visitorId: "visitor-abc-123" });
    expect(inserts[0]).toMatchObject({ source: null });
  });

  it("records the post's campaign tag from the cookie", async () => {
    sourceCookie = "instagram_bio";
    campaignCookie = "reel-a-1117";
    await post({ event: "claim_click", visitorId: "visitor-abc-123" });
    expect(inserts[0]).toMatchObject({ source: "instagram_bio", campaign: "reel-a-1117" });
  });

  it("drops a campaign cookie that isn't a clean tag", async () => {
    campaignCookie = "Reel A <script>";
    await post({ event: "claim_click", visitorId: "visitor-abc-123" });
    expect(inserts[0]).not.toHaveProperty("campaign");
  });

  it("leaves the campaign key out without a tag, so events survive a missing column", async () => {
    await post({ event: "claim_click", visitorId: "visitor-abc-123" });
    expect(inserts[0]).not.toHaveProperty("campaign");
  });

  it("records founding page views with the founding source", async () => {
    sourceCookie = "meta_ads";
    await post({ kind: "founding", visitorId: "visitor-abc-123" });
    await post({ kind: "founding_claim", visitorId: "visitor-abc-123" });
    expect(inserts).toEqual([
      { table: "page_views", kind: "founding", visitor_id: "visitor-abc-123", vendor_id: null, user_id: null, source: "meta_ads" },
      { table: "page_views", kind: "founding_claim", visitor_id: "visitor-abc-123", vendor_id: null, user_id: null, source: "meta_ads" },
    ]);
  });

  it("credits the landing view to the page's own link tags, not a stale cookie", async () => {
    // The tracker can fire before <SourceCookie> saves the new source, so the
    // cookie still holds an earlier visit's source.
    sourceCookie = "waitlist_email";
    await post({ kind: "founding", visitorId: "visitor-abc-123", params: { utm_source: "meta", utm_medium: "paid_social" } });
    expect(inserts[0]).toMatchObject({ kind: "founding", source: "meta_ads" });
  });

  it("credits the landing view from its tags when there's no cookie yet", async () => {
    sourceCookie = undefined;
    await post({ kind: "founding", visitorId: "visitor-abc-123", params: { utm_source: "instagram", utm_medium: "story" } });
    await post({ kind: "founding_claim", visitorId: "visitor-abc-123", params: { src: "instagram_dm" } });
    expect(inserts.map((r) => r.source)).toEqual(["instagram_story", "instagram_dm"]);
  });

  it("falls back to the cookie on untagged founding pages", async () => {
    sourceCookie = "meta_ads";
    await post({ kind: "founding", visitorId: "visitor-abc-123" });
    await post({ kind: "founding", visitorId: "visitor-abc-123", params: { ref: "not a code!" } });
    expect(inserts.map((r) => r.source)).toEqual(["meta_ads", "meta_ads"]);
  });

  it("ignores tampered tags and never gives non-founding pages a founding tag", async () => {
    sourceCookie = undefined;
    await post({ kind: "founding", visitorId: "visitor-abc-123", params: { utm_source: "meta", evil: "x" } });
    await post({ kind: "founding", visitorId: "visitor-abc-123", params: { utm_source: "x".repeat(41) } });
    await post({ kind: "founding", visitorId: "visitor-abc-123", params: ["meta"] });
    // Founding-style utm_source/utm_medium tags don't tag customer pages...
    await post({ kind: "explore", visitorId: "visitor-abc-123", params: { utm_source: "meta", utm_medium: "paid" } });
    expect(inserts.map((r) => r.source)).toEqual([undefined, undefined, undefined, undefined]);
    expect(inserts.map((r) => r.campaign)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("tags customer pages only from a customer post link (?src= + utm_content), never the founding cookie", async () => {
    sourceCookie = "meta_ads";
    campaignCookie = "reel-a-1117";
    await post({ kind: "explore", visitorId: "visitor-abc-123", params: { src: "facebook_group", utm_content: "c1" } });
    await post({ kind: "plan", visitorId: "visitor-abc-123" });
    expect(inserts).toEqual([
      { table: "page_views", kind: "explore", visitor_id: "visitor-abc-123", vendor_id: null, user_id: null, source: "facebook_group", campaign: "c1" },
      { table: "page_views", kind: "plan", visitor_id: "visitor-abc-123", vendor_id: null, user_id: null },
    ]);
  });

  it("leaves the source off other page views", async () => {
    sourceCookie = "meta_ads";
    await post({ kind: "explore", visitorId: "visitor-abc-123" });
    expect(inserts).toEqual([{ table: "page_views", kind: "explore", visitor_id: "visitor-abc-123", vendor_id: null, user_id: null }]);
  });

  it("accepts the sign-up form view from the browser, but not email confirmation", async () => {
    await post({ event: "signup_view", visitorId: "visitor-abc-123" });
    await post({ event: "email_confirmed", visitorId: "visitor-abc-123" });
    expect(inserts).toEqual([{ table: "funnel_events", event: "signup_view", source: "meta_ads", detail: null, visitor_id: "visitor-abc-123" }]);
  });
});

describe("recordFunnelEvent", () => {
  it("keeps only code-like details, never free text", async () => {
    await recordFunnelEvent("signup_error", { detail: "weak_password" });
    await recordFunnelEvent("signup_error", { detail: "someone@example.com" });
    expect(inserts.map((r) => r.detail)).toEqual(["weak_password", null]);
  });
});

describe("server-side steps carry the browser's visitor id", () => {
  it("reads the evntly_vid cookie when no id is passed (account created, listing saved)", async () => {
    visitorCookie = "0f8c2a1e-5b7d-4c3e-9a1f-2b3c4d5e6f70";
    await recordFunnelEvent("account_created", { detail: "email" });
    await recordFunnelEvent("listing_created", { detail: "assisted" });
    expect(inserts.map((r) => r.visitor_id)).toEqual([visitorCookie, visitorCookie]);
  });

  it("ignores a tampered cookie and an explicit null (admin acting for a vendor)", async () => {
    visitorCookie = "someone@example.com";
    await recordFunnelEvent("email_confirmed", { detail: "code" });
    visitorCookie = "0f8c2a1e-5b7d-4c3e-9a1f-2b3c4d5e6f70";
    await recordFunnelEvent("listing_submitted", { visitorId: null });
    expect(inserts.map((r) => r.visitor_id)).toEqual([null, null]);
  });

  it("an explicit id from the page still wins over the cookie", async () => {
    visitorCookie = "cookie-visitor-123";
    await recordFunnelEvent("draft_saved", { visitorId: "page-visitor-456" });
    expect(inserts[0].visitor_id).toBe("page-visitor-456");
  });

  it("accepts claim_started from the browser; auth/ownership/publish steps are server-only", async () => {
    for (const event of ["claim_started", "auth_completed", "ownership_verified", "listing_published", "profile_enhanced"]) {
      await post({ event, visitorId: "visitor-abc-123" });
    }
    expect(inserts.map((r) => r.event)).toEqual(["claim_started"]);
  });
});

describe("claim funnel helpers", () => {
  it("claim events stay off until CLAIM_FUNNEL_EVENTS=on (migration 20261202100000)", async () => {
    process.env.CLAIM_FUNNEL_EVENTS = "";
    await recordFunnelEvent("auth_completed", { detail: "code" });
    await recordFunnelEvent("account_created", { detail: "email" });
    process.env.CLAIM_FUNNEL_EVENTS = "on";
    expect(inserts.map((r) => r.event)).toEqual(["account_created"]);
  });

  it("auth_completed only counts sign-ins while this browser holds a listing draft", async () => {
    const { recordAuthCompleted } = await import("@/lib/vendor-journey/claim-funnel");
    visitorCookie = "visitor-abc-123";
    await recordAuthCompleted("google");
    draftCookie = "draft-token";
    await recordAuthCompleted("code");
    await recordAuthCompleted(async () => "apple");
    expect(inserts).toEqual([
      expect.objectContaining({ event: "auth_completed", detail: "code", visitor_id: "visitor-abc-123" }),
      expect.objectContaining({ event: "auth_completed", detail: "apple", visitor_id: "visitor-abc-123" }),
    ]);
  });

  it("profile_enhanced only counts listings still being set up", async () => {
    const { recordProfileEnhanced } = await import("@/lib/vendor-journey/claim-funnel");
    await recordProfileEnhanced("approved", "photo");
    await recordProfileEnhanced("draft", "photo");
    await recordProfileEnhanced("draft", "package");
    expect(inserts.map((r) => r.detail)).toEqual(["photo", "package"]);
  });
});

describe("listing steps", () => {
  it("accepts listing_started from the browser but never listing_submitted", async () => {
    await post({ event: "listing_started", visitorId: "visitor-abc-123" });
    await post({ event: "listing_submitted", visitorId: "visitor-abc-123" });
    expect(inserts).toEqual([{ table: "funnel_events", event: "listing_started", source: "meta_ads", detail: null, visitor_id: "visitor-abc-123" }]);
  });
});

// Facebook's in-app browser: the ad's landing view and the Claim tap can come
// from different browser storage, so the source cookie is missing on the tap
// (seen 16 Nov: a Meta ad sign-up whose funnel steps had no source). The
// step's own link tags fix the credit and restore the cookie for later steps.
describe("funnel steps carry the page's link tags", () => {
  it("credits a claim click from its tags when the cookie is missing, and saves the cookie", async () => {
    sourceCookie = undefined;
    const res = await post({
      event: "claim_click",
      visitorId: "visitor-abc-123",
      params: { utm_source: "meta", utm_medium: "paid", utm_content: "b_dj" },
    });
    expect(inserts).toEqual([
      { table: "funnel_events", event: "claim_click", source: "meta_ads", campaign: "b_dj", detail: null, visitor_id: "visitor-abc-123" },
    ]);
    const set = res.headers.getSetCookie().join("\n");
    expect(set).toContain("evntly_fv_src=meta_ads");
    expect(set).toContain("evntly_fv_cmp=b_dj");
  });

  it("prefers the tags over an older cookie but leaves an existing cookie alone", async () => {
    sourceCookie = "instagram_bio";
    const res = await post({ event: "signup_view", visitorId: "visitor-abc-123", params: { src: "direct_outreach" } });
    expect(inserts[0]).toMatchObject({ event: "signup_view", source: "direct_outreach" });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("falls back to the cookie when the tags are tampered with or absent", async () => {
    await post({ event: "claim_click", visitorId: "visitor-abc-123", params: { src: "x".repeat(41) } });
    await post({ event: "claim_click", visitorId: "visitor-abc-123", params: { evil: "1" } });
    expect(inserts.map((r) => r.source)).toEqual(["meta_ads", "meta_ads"]);
  });
});

describe("/api/track ignores crawlers", () => {
  const send = (ua: string, body: unknown) =>
    POST(
      new NextRequest("https://evntlyapp.com/api/track", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { origin: "https://evntlyapp.com", "user-agent": ua },
      })
    );

  it("records nothing for Meta's ad-review crawler, but still records a phone", async () => {
    for (const body of [{ event: "claim_click", visitorId: "visitor-123456" }, { kind: "founding", visitorId: "visitor-123456" }]) {
      const res = await send("facebookexternalhit/1.1", body);
      expect(res.status).toBe(204);
    }
    expect(inserts).toHaveLength(0);

    await send("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 Instagram 357.0", { kind: "founding", visitorId: "visitor-123456" });
    expect(inserts.filter((r) => r.table === "page_views")).toHaveLength(1);
  });
});
