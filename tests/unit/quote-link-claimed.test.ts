import { describe, expect, it } from "vitest";
import { claimedQuoteView } from "@/lib/quote-link-claimed";

// /q/<token> for the customer who claimed it: after accepting, the page
// re-renders on the server and must say so, never offer to accept again.

const now = new Date("2027-01-01T00:00:00Z");
const later = "2027-01-20T13:00:00Z";
const earlier = "2026-12-30T13:00:00Z";

describe("claimedQuoteView", () => {
  it("accepted (or with a booking): says so and links to Bookings with a plain href", () => {
    for (const q of [
      { status: "accepted", booking_id: null, expires_at: later },
      { status: "quoted", booking_id: "b-1", expires_at: later },
    ]) {
      const v = claimedQuoteView(q, "Harbour Beats", { now });
      expect(v.kind).toBe("accepted");
      expect(v.title).toContain("Quote accepted");
      expect(v.cta.href).toBe("/dashboard/bookings");
      expect(`${v.title} ${v.body}`).not.toMatch(/can accept/);
    }
  });

  it("still open: the current text, with the real accept-by date", () => {
    const v = claimedQuoteView({ status: "quoted", booking_id: null, expires_at: later }, "Harbour Beats", { now, formatDate: () => "Thu 21 January 2027" });
    expect(v.kind).toBe("open");
    expect(v.title).toBe("This quote is in your account");
    expect(v.body).toBe("You'll find it in Quotes, where you can accept it until Thu 21 January 2027.");
    expect(v.cta.href).toBe("/dashboard/quotes");
  });

  it("expired, cancelled and declined each get their own message", () => {
    expect(claimedQuoteView({ status: "expired", booking_id: null, expires_at: earlier }, "HB", { now }).kind).toBe("expired");
    // Past its date but not yet swept by the expiry job.
    expect(claimedQuoteView({ status: "quoted", booking_id: null, expires_at: earlier }, "HB", { now }).title).toBe("This quote has expired");
    expect(claimedQuoteView({ status: "cancelled", booking_id: null, expires_at: later }, "HB", { now }).title).toBe("You cancelled this quote");
    expect(claimedQuoteView({ status: "declined", booking_id: null, expires_at: later }, "HB", { now }).title).toBe("This quote is no longer available");
  });

  it("falls back to the open text if the quote can't be read", () => {
    expect(claimedQuoteView(null, "HB", { now }).kind).toBe("open");
  });
});
