// Co-planners: inviting people you plan an event with onto a booking.
// The database (20261223090000_booking_connections) is the gate for every
// rule here; these helpers only shape input and wording for the app.

/** Invite tokens are 64 lowercase hex characters (only their hash is stored). */
export const INVITE_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** People who can join one booking, besides the customer who made it. */
export const MAX_BOOKING_MEMBERS = 5;

export const INVITE_DAYS = 7;

export function isInviteToken(value: string | null | undefined): value is string {
  return !!value && INVITE_TOKEN_PATTERN.test(value);
}

export function invitePath(token: string) {
  return `/invite/${token}`;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Optional invite email: "" means none, a bad address is an error. */
export function normaliseInviteEmail(raw: string | null | undefined): { email: string | null } | { error: string } {
  const email = (raw ?? "").trim().toLowerCase();
  if (!email) return { email: null };
  if (email.length > 254 || !EMAIL.test(email)) return { error: "Check the email address." };
  return { email };
}

export type InviteStatus =
  | "ok"
  | "member"
  | "own_booking"
  | "vendor"
  | "revoked"
  | "used"
  | "expired"
  | "cancelled"
  | "wrong_email"
  | "full"
  | "invalid";

/** What the invite page says when the link can't be used. */
export function inviteProblem(status: string): { title: string; body: string } | null {
  switch (status as InviteStatus) {
    case "ok":
    case "member":
      return null;
    case "own_booking":
      return { title: "This is your booking", body: "You made this booking, so you're already in it. Share the link with the person you want to add." };
    case "vendor":
      return { title: "You're the vendor on this booking", body: "Invites are for the people planning the event with your customer." };
    case "revoked":
      return { title: "This invite was cancelled", body: "Ask the person who sent it for a new link." };
    case "used":
      return { title: "This invite has already been used", body: "Each link works once. Ask the person who sent it for a new one." };
    case "expired":
      return { title: "This invite has expired", body: `Invite links last ${INVITE_DAYS} days. Ask the person who sent it for a new one.` };
    case "cancelled":
      return { title: "This booking was cancelled", body: "There's nothing to join any more." };
    case "wrong_email":
      return {
        title: "This invite is for a different email address",
        body: "Log in with the address it was sent to. If you've just signed up with it, confirm your email first.",
      };
    case "full":
      return { title: "This booking is full", body: `A booking can have up to ${MAX_BOOKING_MEMBERS} people besides the person who made it.` };
    default:
      return { title: "This invite link doesn't work", body: "Check you copied the whole link, or ask the person who sent it for a new one." };
  }
}

export type ConnectionBooking = {
  id: string;
  provider_name: string | null;
  service_type: string | null;
  event_date: string | null;
  status: string | null;
};

/** The bookings column of my_connections(), defensively typed. */
export function parseConnectionBookings(value: unknown): ConnectionBooking[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((b): b is Record<string, unknown> => !!b && typeof b === "object" && typeof (b as { id?: unknown }).id === "string")
    .map((b) => ({
      id: b.id as string,
      provider_name: typeof b.provider_name === "string" ? b.provider_name : null,
      service_type: typeof b.service_type === "string" ? b.service_type : null,
      event_date: typeof b.event_date === "string" ? b.event_date : null,
      status: typeof b.status === "string" ? b.status : null,
    }));
}

/** "MM" style initials for an avatar fallback. */
export function initialsFor(name: string) {
  const parts = name.replace(/\./g, "").trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "?").slice(0, 2)).toUpperCase();
}
