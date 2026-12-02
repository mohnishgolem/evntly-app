import { describe, expect, it } from "vitest";
import { completionSteps, descriptionMinFor, descriptionOk, isListingComplete, minPhotosFor, pickListingReminders, recommendedPhotosFor } from "@/lib/listing-completion";
import { stepComplete, EMPTY_DRAFT } from "@/lib/vendor-journey/draft";
import { plainDescription } from "@/lib/vendor-journey/plain-description";
import { missingParts } from "@/lib/onboarding-reminders";

const LONG = "x".repeat(150);
const MID = "y".repeat(80);

describe("per-category photo minimum (same rule as public.listing_completion)", () => {
  it("one photo to submit in every category (20261208090000); more recommended by category", () => {
    for (const c of ["dj", "mc", "celebrant", "event_planner"]) expect(minPhotosFor(c)).toBe(1);
    for (const c of ["photographer", "videographer", "florist", "decorator", "makeup_artist", "cakes_desserts", "caterer", "venue", null, undefined]) expect(minPhotosFor(c)).toBe(1);
    expect(recommendedPhotosFor("photographer")).toBe(6);
    expect(recommendedPhotosFor("florist")).toBe(3);
    expect(recommendedPhotosFor("dj")).toBe(2);
  });
  it("descriptions: 150+ characters for service-led, 80+ for everyone else", () => {
    expect(descriptionMinFor("dj")).toBe(150);
    expect(descriptionMinFor("florist")).toBe(80);
    expect(descriptionMinFor(null)).toBe(80);
    expect(descriptionOk("dj", "short")).toBe(false);
    expect(descriptionOk("dj", MID)).toBe(false);
    expect(descriptionOk("dj", LONG)).toBe(true);
    expect(descriptionOk("photographer", "")).toBe(false);
    expect(descriptionOk("photographer", "  " + "y".repeat(79) + "  ")).toBe(false); // trimmed
    expect(descriptionOk("photographer", MID)).toBe(true);
  });
  it("the builder prepares a description long enough for visual categories, for the vendor to confirm", () => {
    for (const serviceType of ["photographer", "florist", "venue", "makeup_artist"]) {
      const bio = plainDescription({ serviceType, businessName: "Bloom & Co", city: "Parramatta", eventTypes: ["Wedding"], notes: "" });
      expect(bio.trim().length, serviceType).toBeGreaterThanOrEqual(80);
      expect(stepComplete("about", { ...EMPTY_DRAFT, serviceType, bio })).toBe(true);
    }
    expect(stepComplete("about", { ...EMPTY_DRAFT, serviceType: "dj", bio: MID })).toBe(false);
  });
  it("isListingComplete: one photo plus the category's description rule", () => {
    expect(isListingComplete({ photos: 1, packages: 1, category: "dj", description: LONG })).toBe(true);
    expect(isListingComplete({ photos: 1, packages: 1, category: "dj", description: "short" })).toBe(false);
    expect(isListingComplete({ photos: 1, packages: 1, category: "photographer", description: MID })).toBe(true);
    expect(isListingComplete({ photos: 0, packages: 1, category: "photographer", description: MID })).toBe(false);
    expect(isListingComplete({ photos: 3, packages: 1, category: "photographer", description: "short" })).toBe(false);
    expect(isListingComplete({ photos: 3, packages: 1, category: "photographer", description: MID })).toBe(true);
    expect(isListingComplete({ photos: 3, packages: 1 })).toBe(true); // legacy caller, no category
    expect(isListingComplete({ photos: 0, packages: 1 })).toBe(false); // no category: 1 photo
  });
  it("the checklist asks a DJ for one photo and the description", () => {
    const steps = completionSteps({ photos: 0, packages: 0, status: "draft", category: "dj", description: "short" });
    expect(steps.find((s) => s.key === "photos")).toMatchObject({ label: "Add a photo of you at work or your setup", detail: "1 needed · 2 recommended" });
    expect(steps.find((s) => s.key === "description")).toMatchObject({ done: false, detail: "5 of 150 characters" });
    expect(completionSteps({ photos: 0, packages: 0, status: "draft", category: "florist", description: "Fresh" }).find((s) => s.key === "description")).toMatchObject({ label: "Describe your work (80+ characters)", done: false, detail: "5 of 80 characters" });
    expect(completionSteps({ photos: 0, packages: 0, status: "draft" }).some((s) => s.key === "description")).toBe(false); // legacy caller
  });
  it("reminders name what's actually missing for the category", () => {
    expect(missingParts(0, 1, "dj", "short")).toBe("1 photo of your work and a description of how you run the day (150+ characters)");
    expect(missingParts(0, 1, "photographer", MID)).toBe("1 photo of your work");
    expect(missingParts(1, 1, "photographer", MID)).toBe("");
    expect(missingParts(3, 1, "photographer", "short")).toBe("a short description of your work (80+ characters)");
    expect(missingParts(0, 1)).toBe("1 photo of your work"); // legacy caller
    const now = new Date("2026-12-03T00:00:00Z");
    const d = { id: "p1", name: "Beats", owner_user_id: "u1", created_at: "2026-12-01T00:00:00Z", category: "dj", description: LONG };
    const rows = { photos: [{ provider_id: "p1" }], packages: [{ provider_id: "p1" }], sent: [] };
    expect(pickListingReminders([d], rows, now)).toHaveLength(0); // complete: no reminder
  });
});
