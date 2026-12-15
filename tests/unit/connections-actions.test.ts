import { beforeEach, describe, expect, it, vi } from "vitest";

// Connections server actions with a fake Supabase client. The rules
// themselves (who may invite, expiry, one use, the cap) live in the database
// and are tested in tests/sql/booking-connections.test.ts and
// supabase/tests/booking_connections_regression.body.sql. Email is mocked:
// nothing is ever sent from here.

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "cara@example.invalid", user_metadata: { full_name: "Cara Jones" } };
const TOKEN = "a".repeat(64);

const rpc = vi.fn();
let currentUser: typeof USER | null = USER;
const fakeClient = {
  auth: { getUser: async () => ({ data: { user: currentUser } }) },
  rpc: (...args: unknown[]) => rpc(...args),
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { provider_name: "Beat Drop DJs", event_date: "2027-03-01" } }) }) }),
  }),
};

const sendEmail = vi.fn(async () => undefined);
const rateLimit = vi.fn(async () => true);
const redirect = vi.fn((path: string) => {
  throw new Error(`REDIRECT ${path}`);
});

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient }));
vi.mock("@/lib/email", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...(a as [])), formatEventDate: (d: string) => d }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => rateLimit(...(a as [])), RATE_LIMIT_ERROR: "Too many attempts." }));
vi.mock("@/lib/config", () => ({ SITE_URL: "https://evntly.test" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => fn() }));
vi.mock("next/navigation", () => ({ redirect: (p: string) => redirect(p) }));

const { createBookingInvite, acceptBookingInvite, leaveBooking, removeBookingMember, revokeBookingInvite } = await import(
  "@/lib/actions/connections"
);

beforeEach(() => {
  rpc.mockReset();
  sendEmail.mockClear();
  rateLimit.mockReset();
  rateLimit.mockResolvedValue(true);
  redirect.mockClear();
  currentUser = USER;
});

describe("createBookingInvite", () => {
  it("returns a link with the token and sends no email when none is given", async () => {
    rpc.mockResolvedValue({ data: [{ invite_id: "i1", token: TOKEN, expires_at: "2027-01-01T00:00:00Z" }], error: null });
    const res = await createBookingInvite("b1", "");
    expect(res).toEqual({ url: `https://evntly.test/invite/${TOKEN}`, expiresAt: "2027-01-01T00:00:00Z", emailed: false });
    expect(rpc).toHaveBeenCalledWith("create_booking_invite", { p_booking_id: "b1", p_email: null });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("emails the link to a normalised address, with a footer for people without an account", async () => {
    rpc.mockResolvedValue({ data: [{ invite_id: "i1", token: TOKEN, expires_at: "2027-01-01T00:00:00Z" }], error: null });
    const res = await createBookingInvite("b1", "  Mo@Example.COM ");
    expect(res).toMatchObject({ emailed: true });
    expect(rpc).toHaveBeenCalledWith("create_booking_invite", { p_booking_id: "b1", p_email: "mo@example.com" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [mail] = sendEmail.mock.calls[0] as unknown as [{ to: string; cta: { path: string }; footer: string; subject: string }];
    expect(mail.to).toBe("mo@example.com");
    expect(mail.cta.path).toBe(`/invite/${TOKEN}`);
    expect(mail.subject).toContain("Cara J.");
    expect(mail.footer).toMatch(/ignore this email/);
    expect(rateLimit).toHaveBeenCalledWith("bookingInviteEmail", "mo@example.com");
  });

  it("refuses a bad or own address before calling the database", async () => {
    expect(await createBookingInvite("b1", "not-an-email")).toEqual({ error: "Check the email address." });
    expect(await createBookingInvite("b1", "CARA@example.invalid")).toEqual({ error: "That's your own email address." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes the database's reason through, but not internal errors", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Only the person who made this booking can invite people to it." } });
    expect(await createBookingInvite("b1")).toEqual({ error: "Only the person who made this booking can invite people to it." });
    rpc.mockResolvedValue({ data: null, error: { message: "permission denied for function create_booking_invite" } });
    expect(await createBookingInvite("b1")).toEqual({ error: "Something went wrong. Please try again." });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("is rate limited and needs a session", async () => {
    rateLimit.mockResolvedValue(false);
    expect(await createBookingInvite("b1")).toEqual({ error: "Too many attempts." });
    currentUser = null;
    expect(await createBookingInvite("b1")).toEqual({ error: "Please log in again." });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("acceptBookingInvite", () => {
  it("rejects a malformed token without calling the database", async () => {
    expect(await acceptBookingInvite("abc")).toEqual({ error: "This invite link isn't valid." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("joins and goes to the booking", async () => {
    rpc.mockResolvedValue({ data: "b1", error: null });
    await expect(acceptBookingInvite(TOKEN)).rejects.toThrow("REDIRECT /bookings/b1?joined=1");
    expect(rpc).toHaveBeenCalledWith("accept_booking_invite", { p_token: TOKEN });
  });

  it("shows why an invite can't be used", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "This invite has expired. Ask for a new link." } });
    expect(await acceptBookingInvite(TOKEN)).toEqual({ error: "This invite has expired. Ask for a new link." });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("removing people", () => {
  it("leaving removes the caller, by their own id", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(leaveBooking("b1")).rejects.toThrow("REDIRECT /profile/co-planners");
    expect(rpc).toHaveBeenCalledWith("remove_booking_member", { p_booking_id: "b1", p_user_id: USER.id });
  });

  it("removing someone checks the id shape and reports the database's refusal", async () => {
    expect(await removeBookingMember("b1", "nope")).toEqual({ error: "That person isn't on this booking." });
    rpc.mockResolvedValue({ data: null, error: { message: "Only the person who made this booking can remove people from it." } });
    expect(await removeBookingMember("b1", "22222222-2222-4222-8222-222222222222")).toEqual({
      error: "Only the person who made this booking can remove people from it.",
    });
  });

  it("cancelling an invite goes through the database", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await revokeBookingInvite("b1", "33333333-3333-4333-8333-333333333333")).toEqual({ success: true });
    expect(rpc).toHaveBeenCalledWith("revoke_booking_invite", { p_invite_id: "33333333-3333-4333-8333-333333333333" });
  });
});
