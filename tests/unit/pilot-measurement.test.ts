import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyLinkVisit, clientLabel } from "@/lib/vendor-journey/link-views";

const read = (p: string) => readFileSync(path.resolve(import.meta.dirname, "../..", p), "utf8");

// Real user agents (2026 formats) for the chat apps vendors use.
const UA = {
  metaPreview: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  metaAgent: "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  whatsapp: "WhatsApp/2.24.6.77 A",
  imessage: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
  gmailProxy: "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)",
  instagramIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_5; en_AU)",
  facebookAndroid: "Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.45.71;]",
  messengerIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/490.0]",
  iphoneSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  androidChrome: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};

describe("claim link visits: people vs link previews", () => {
  it("counts chat-app and crawler fetches as previews, never as people", () => {
    for (const ua of [UA.metaPreview, UA.metaAgent, UA.whatsapp, UA.imessage, UA.gmailProxy, "", "curl/8.4.0"]) {
      expect(classifyLinkVisit(ua).kind).toBe("preview");
    }
    expect(classifyLinkVisit(null).kind).toBe("preview");
  });

  it("counts in-app browsers and phone browsers as people, with a coarse label", () => {
    expect(classifyLinkVisit(UA.instagramIos)).toEqual({ kind: "human", label: "Instagram in-app" });
    expect(classifyLinkVisit(UA.facebookAndroid)).toEqual({ kind: "human", label: "Facebook/Messenger in-app" });
    expect(classifyLinkVisit(UA.messengerIos)).toEqual({ kind: "human", label: "Facebook/Messenger in-app" });
    expect(classifyLinkVisit(UA.iphoneSafari)).toEqual({ kind: "human", label: "iPhone Safari" });
    expect(classifyLinkVisit(UA.androidChrome)).toEqual({ kind: "human", label: "Android Chrome" });
  });

  it("stores a label, never the user agent", () => {
    expect(clientLabel(UA.instagramIos)).not.toContain("iPhone15");
  });

  it("records after the response, never the token, deduped per 30 minutes", () => {
    const page = read("src/app/become-a-vendor/claim/[token]/page.tsx");
    expect(page).toContain("after(() => recordClaimVisit(token, userAgent))");
    const lib = read("src/lib/vendor-journey/link-views.ts");
    expect(lib).toContain("hashInviteToken(token)");
    expect(lib).toContain('row.origin !== "assisted"');
    expect(lib).toContain("30 * 60_000");
    expect(lib).toMatch(/logDraftEvent\(row\.id, action, null, visit\.label\)/);
  });
});

describe("copied is never sent", () => {
  const actions = read("src/lib/actions/admin-vendor-drafts.ts");
  const copied = actions.slice(actions.indexOf("export async function adminLogLinkCopied"), actions.indexOf("/** Owner changed their mind"));

  it("copying logs link_copied only, for admins, and never sets link_sent_at", () => {
    expect(copied).toContain("await requireAdmin()");
    expect(copied).toContain('"link_copied"');
    expect(copied).not.toContain("link_sent_at");
  });

  it("Mark sent sets link_sent_at and logs link_sent", () => {
    const sent = actions.slice(actions.indexOf("export async function adminMarkLinkSent"), actions.indexOf("export async function adminLogLinkCopied"));
    expect(sent).toContain("link_sent_at");
    expect(sent).toContain('"link_sent"');
  });

  it("the Copy button logs a copy, and the box says only Mark sent counts", () => {
    const ui = read("src/components/vendor-journey/admin-draft-tools.tsx");
    expect(ui).toContain("void adminLogLinkCopied(link)");
    expect(ui).toContain("only &quot;Mark sent&quot; counts as sent");
  });
});

describe("migration", () => {
  it("adds the four pilot events and keeps every existing one", () => {
    const up = read("supabase/migrations/20261210090000_draft_link_events.sql");
    for (const a of ["link_viewed", "link_previewed", "link_copied", "link_sent", "link_opened", "ownership_rejected", "link_requested"]) expect(up).toContain(`'${a}'`);
    const down = read("supabase/rollbacks/20261210090000_draft_link_events.down.sql");
    expect(down).toContain("delete from public.vendor_listing_draft_events where action in ('link_viewed', 'link_previewed', 'link_copied', 'link_sent')");
  });
});
