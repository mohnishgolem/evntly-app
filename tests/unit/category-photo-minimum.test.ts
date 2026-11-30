import { describe, expect, it } from "vitest";
import { completionSteps, descriptionOk, isListingComplete, minPhotosFor, pickListingReminders } from "@/lib/listing-completion";
import { missingParts } from "@/lib/onboarding-reminders";

const LONG = "x".repeat(150);

describe("per-category photo minimum (same rule as public.listing_completion)", () => {
  it("service-led categories need 1 photo; everyone else 3", () => {
    for (const c of ["dj", "mc", "celebrant", "event_planner"]) expect(minPhotosFor(c)).toBe(1);
    for (const c of ["photographer", "videographer", "florist", "decorator", "makeup_artist", "cakes_desserts", "caterer", "venue", null, undefined]) expect(minPhotosFor(c)).toBe(3);
  });
  it("service-led categories also need a 150-character description", () => {
    expect(descriptionOk("dj", "short")).toBe(false);
    expect(descriptionOk("dj", LONG)).toBe(true);
    expect(descriptionOk("photographer", "")).toBe(true);
  });
  it("isListingComplete follows the category when given, the 3-photo default when not", () => {
    expect(isListingComplete({ photos: 1, packages: 1, category: "dj", description: LONG })).toBe(true);
    expect(isListingComplete({ photos: 1, packages: 1, category: "dj", description: "short" })).toBe(false);
    expect(isListingComplete({ photos: 1, packages: 1, category: "photographer" })).toBe(false);
    expect(isListingComplete({ photos: 1, packages: 1 })).toBe(false); // no category: 3 photos
  });
  it("the checklist asks a DJ for one photo and the description", () => {
    const steps = completionSteps({ photos: 0, packages: 0, status: "draft", category: "dj", description: "short" });
    expect(steps.find((s) => s.key === "photos")).toMatchObject({ label: "Add a photo of you at work or your setup", detail: "0 of 1 added" });
    expect(steps.find((s) => s.key === "description")).toMatchObject({ done: false, detail: "5 of 150 characters" });
    expect(completionSteps({ photos: 0, packages: 0, status: "draft", category: "florist" }).some((s) => s.key === "description")).toBe(false);
  });
  it("reminders name what's actually missing for the category", () => {
    expect(missingParts(0, 1, "dj", "short")).toBe("1 photo of your work and a description of how you run the day (150+ characters)");
    expect(missingParts(1, 1, "photographer")).toMatch(/^2 more photos/);
    const now = new Date("2026-12-03T00:00:00Z");
    const d = { id: "p1", name: "Beats", owner_user_id: "u1", created_at: "2026-12-01T00:00:00Z", category: "dj", description: LONG };
    const rows = { photos: [{ provider_id: "p1" }], packages: [{ provider_id: "p1" }], sent: [] };
    expect(pickListingReminders([d], rows, now)).toHaveLength(0); // complete: no reminder
  });
});
