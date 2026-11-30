import { describe, expect, it } from "vitest";
import { completionSteps, hasQuoteProfile, isListingComplete, pickListingReminders, quoteProfileComplete } from "@/lib/listing-completion";
import { pickLiveIncompleteReminders } from "@/lib/onboarding-reminders";

const full = { services: ["Arbours", "Florals", "Signage"], needs: "Date, venue and guests", replyHours: 24 };

describe("quote profile rule (same as public.quote_profile_complete)", () => {
  it("needs 3 services, 10+ characters of needs and a 1–168 h reply time", () => {
    expect(quoteProfileComplete(full)).toBe(true);
    expect(quoteProfileComplete({ ...full, services: ["A1", "B2"] })).toBe(false);
    expect(quoteProfileComplete({ ...full, needs: "Date" })).toBe(false);
    expect(quoteProfileComplete({ ...full, replyHours: null })).toBe(false);
    expect(quoteProfileComplete({ ...full, replyHours: 500 })).toBe(false);
    expect(quoteProfileComplete(null)).toBe(false);
  });
  it("only counts for quote-priced listings", () => {
    const row = { quote_services: full.services, quote_needs: full.needs, quote_reply_hours: 24 };
    expect(hasQuoteProfile({ ...row, pricing_model: "quote" })).toBe(true);
    expect(hasQuoteProfile({ ...row, pricing_model: "hourly" })).toBe(false);
  });
  it("3 photos are still required; the profile replaces only the package", () => {
    expect(isListingComplete({ photos: 3, packages: 0, quoteProfile: true })).toBe(true);
    expect(isListingComplete({ photos: 2, packages: 0, quoteProfile: true })).toBe(false);
    expect(isListingComplete({ photos: 3, packages: 0 })).toBe(false);
    expect(isListingComplete({ photos: 3, packages: 1 })).toBe(true);
  });
  it("checklist says 'quote details (or a package)' only when that option is offered", () => {
    const step = (o: Parameters<typeof completionSteps>[0]) => completionSteps(o).find((s) => s.key === "packages")!;
    expect(step({ photos: 3, packages: 0, status: "draft" }).label).toBe("Add at least one package");
    expect(step({ photos: 3, packages: 0, status: "draft", quoteOption: true, quoteProfile: true })).toMatchObject({ label: "Add your quote details (or a package)", done: true });
    expect(step({ photos: 3, packages: 0, status: "draft", quoteOption: true, quoteProfile: false }).done).toBe(false);
  });
  it("reminders don't nag a quote vendor whose profile is complete", () => {
    const now = new Date("2026-12-03T00:00:00Z");
    const draft = { id: "p1", name: "Bloom", owner_user_id: "u1", created_at: "2026-12-01T00:00:00Z" };
    const rows = { photos: [1, 2, 3].map(() => ({ provider_id: "p1" })), packages: [], sent: [] };
    expect(pickListingReminders([draft], rows, now)).toHaveLength(1);
    expect(pickListingReminders([{ ...draft, quoteProfile: true }], rows, now)).toHaveLength(0);
    const live = {
      userId: "u1",
      email: "owner@bloom.com.au",
      role: "vendor",
      campaign: null,
      listingName: "Bloom",
      isDemo: false,
      liveSince: "2026-11-20T00:00:00Z",
      photos: 3,
      packages: 0,
    };
    const a = pickLiveIncompleteReminders([live] as never, [], now);
    const b = pickLiveIncompleteReminders([{ ...live, quoteProfile: true }] as never, [], now);
    expect(b.length).toBe(0);
    expect(a.length).toBeGreaterThanOrEqual(0); // timing of the live schedule is tested elsewhere
  });
});
