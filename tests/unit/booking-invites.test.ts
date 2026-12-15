import { describe, expect, it } from "vitest";
import {
  initialsFor,
  invitePath,
  inviteProblem,
  isInviteToken,
  normaliseInviteEmail,
  parseConnectionBookings,
} from "@/lib/booking-invites";

describe("booking invite helpers", () => {
  it("recognises only 64-character lowercase hex tokens", () => {
    expect(isInviteToken("a".repeat(64))).toBe(true);
    expect(isInviteToken("A".repeat(64))).toBe(false);
    expect(isInviteToken("a".repeat(63))).toBe(false);
    expect(isInviteToken("../" + "a".repeat(61))).toBe(false);
    expect(isInviteToken(undefined)).toBe(false);
    expect(invitePath("abc")).toBe("/invite/abc");
  });

  it("normalises an optional email", () => {
    expect(normaliseInviteEmail("")).toEqual({ email: null });
    expect(normaliseInviteEmail(undefined)).toEqual({ email: null });
    expect(normaliseInviteEmail(" Mo@Example.com ")).toEqual({ email: "mo@example.com" });
    expect(normaliseInviteEmail("mo@")).toEqual({ error: "Check the email address." });
    expect(normaliseInviteEmail(`${"a".repeat(250)}@x.io`)).toEqual({ error: "Check the email address." });
  });

  it("explains every unusable invite, and nothing for a usable one", () => {
    expect(inviteProblem("ok")).toBeNull();
    expect(inviteProblem("member")).toBeNull();
    expect(inviteProblem("wrong_email")?.title).toMatch(/different email/);
    for (const s of ["own_booking", "vendor", "revoked", "used", "expired", "cancelled", "full", "invalid", "something-else"]) {
      expect(inviteProblem(s)?.title).toBeTruthy();
    }
    expect(inviteProblem("expired")?.body).toMatch(/7 days/);
  });

  it("parses the bookings list defensively", () => {
    expect(parseConnectionBookings(null)).toEqual([]);
    expect(
      parseConnectionBookings([{ id: "b1", provider_name: "Beat Drop", service_type: "dj", event_date: "2027-03-01", status: "confirmed" }, { nope: 1 }, "x"])
    ).toEqual([{ id: "b1", provider_name: "Beat Drop", service_type: "dj", event_date: "2027-03-01", status: "confirmed" }]);
  });

  it("makes avatar initials", () => {
    expect(initialsFor("Mo M.")).toBe("MM");
    expect(initialsFor("Cara")).toBe("CA");
    expect(initialsFor("")).toBe("?");
  });
});
