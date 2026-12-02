import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EMPTY_DRAFT, MAX_QUOTE_SERVICES, parseDraft, preparedQuoteProfile } from "@/lib/vendor-journey/draft";

// 2 Dec onboarding friction fixes: quote details prepared with the draft,
// "I use a different email" on the claim page, and the admin email correction.
const read = (p: string) => readFileSync(path.resolve(import.meta.dirname, "../..", p), "utf8");

describe("prepared quote profile on the draft", () => {
  it("leaves old drafts exactly as they were", () => {
    const d = parseDraft({ ...EMPTY_DRAFT, serviceType: "photographer", businessName: "Apryshot", pricingModel: "quote" });
    expect(d.quoteServices).toBeUndefined();
    expect(d.quoteNeeds).toBeUndefined();
    expect(preparedQuoteProfile(d)).toBeNull();
  });

  it("cleans services the way save_quote_profile does (trim, 2–60 chars, no duplicates, at most 12)", () => {
    const many = Array.from({ length: 20 }, (_, i) => `Service ${i}`);
    const d = parseDraft({
      ...EMPTY_DRAFT,
      pricingModel: "quote",
      quoteServices: ["  Wedding photography ", "Wedding photography", "x", "", "a".repeat(80), ...many],
      quoteNeeds: "  Date, venue, hours of coverage  ",
    });
    expect(d.quoteServices?.[0]).toBe("Wedding photography");
    expect(d.quoteServices).not.toContain("x");
    expect(d.quoteServices?.filter((s) => s === "Wedding photography")).toHaveLength(1);
    expect(d.quoteServices?.every((s) => s.length >= 2 && s.length <= 60)).toBe(true);
    expect(d.quoteServices).toHaveLength(MAX_QUOTE_SERVICES);
    expect(d.quoteNeeds).toBe("Date, venue, hours of coverage");
  });

  it("only applies to custom-quote drafts and never carries a price", () => {
    const quote = parseDraft({ ...EMPTY_DRAFT, pricingModel: "quote", quoteServices: ["Weddings", "Engagements", "Portraits"], quoteNeeds: "Date and venue" });
    expect(preparedQuoteProfile(quote)).toEqual({ services: ["Weddings", "Engagements", "Portraits"], needs: "Date and venue" });
    expect(JSON.stringify(preparedQuoteProfile(quote))).not.toMatch(/price|\$/i);
    const priced = parseDraft({ ...quote, pricingModel: "from", basePrice: 300 });
    expect(preparedQuoteProfile(priced)).toBeNull();
  });

  it("is copied once, as the owner, into an empty quote profile, behind LISTING_QUOTE_PROFILE, with their reply time left to them", () => {
    const src = read("src/lib/actions/vendor-journey.ts");
    const block = src.slice(src.indexOf("const quote = preparedQuoteProfile(draft)"), src.indexOf('if (row.origin === "assisted" && photoHelp)'));
    expect(block).toContain("quoteProfileEnabled()");
    expect(block).toContain("!existing?.quote_services?.length && !existing?.quote_needs");
    expect(block).toContain('"save_quote_profile"');
    expect(block).toContain("p_reply_hours: null");
    expect(block).toContain('p_display: "quote"');
    // The owner's own client (save_quote_profile checks auth.uid()), never the service role.
    expect(block).not.toContain("draftsDb");
  });

  it("asks the admin for the owner's own words, not a price", () => {
    const form = read("src/components/vendor-journey/admin-draft-tools.tsx");
    expect(form).toContain('draft.pricingModel === "quote"');
    expect(form).toContain("What they offer (one per line, 3 or more)");
    expect(form).toContain("What they need to know to quote");
  });
});

describe('claim page: "I use a different email"', () => {
  const flow = read("src/lib/actions/claim-flow.ts");
  const branch = flow.slice(flow.indexOf('if (reason === "wrong_email")'), flow.indexOf("const note = `${DECLINE_REASONS[reason]}"));

  it("is a request for staff, never a change made by whoever holds the link", () => {
    expect(branch).toContain('"link_requested"');
    expect(branch).not.toMatch(/\.update\(/);
    expect(branch).not.toMatch(/revoked_at|do_not_contact|\.email\s*=/);
    expect(branch).toContain("emailAdmins");
  });

  it("emails the team at most once a day per invitation and isn't counted as a decline", () => {
    expect(branch).toContain("if (!logged) return { done };");
    expect(branch).not.toContain('recordFunnelEvent("claim_declined"');
    expect(flow).toContain("24 * 3_600_000");
  });

  it("is offered on the claim page and says the email is never changed there", () => {
    const form = read("src/components/vendor-journey/claim-form.tsx");
    expect(form).toContain('{ reason: "wrong_email", label: "I use a different email" }');
    expect(form).toContain("we\n        never change it from this page");
  });
});

describe("admin: correct owner email", () => {
  const actions = read("src/lib/actions/admin-vendor-drafts.ts");
  const fn = actions.slice(actions.indexOf("export async function adminCorrectOwnerEmail"), actions.indexOf("const verifySchema"));

  it("needs an admin with MFA and a note of where the owner confirmed it", () => {
    expect(fn).toContain("await requireAdmin()");
    expect(actions).toContain("Say where the owner confirmed the new email");
  });

  it("only touches open, unclaimed prepared drafts", () => {
    expect(fn).toContain('old.origin !== "assisted"');
    expect(fn).toContain("if (old.claimed_at)");
    expect(fn).toContain("if (old.revoked_at)");
    expect(fn).toContain('.is("claimed_at", null)');
  });

  it("cancels the old link, then prepares the draft again through the database checks", () => {
    expect(fn.indexOf("revoked_at: new Date().toISOString()")).toBeLessThan(fn.indexOf('db.rpc("prepare_assisted_draft"'));
    expect(fn).toContain('p_email_source: "owner_provided"');
    expect(fn).toContain('"link_revoked"');
    // Never rewrites the email on the existing row (the draft guard forbids it too).
    expect(fn).not.toMatch(/update\(\{[^}]*email:/);
  });
});
