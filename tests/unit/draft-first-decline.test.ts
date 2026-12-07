import { beforeEach, describe, expect, it, vi } from "vitest";

// Draft-first invites (20261214090000): "Not for me" on the claim page cancels
// the invite at once and adds the business to do-not-contact; owner-yes drafts
// keep the staff-confirmed flow.
const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
const events: string[] = [];
const admins: string[] = [];
const funnel: string[] = [];
let rpcResult: { data: unknown; error: { message: string } | null } = { data: true, error: null };
let found: { row: Record<string, unknown>; draft: { businessName: string }; tokenHash: string } | null = null;
let inviteState: Record<string, unknown> | null = null;

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/funnel-events", () => ({ recordFunnelEvent: vi.fn(async (e: string) => void funnel.push(e)), visitorIdFromCookie: vi.fn() }));
vi.mock("@/lib/founding/notify", () => ({ emailAdmins: vi.fn(async (subject: string) => void admins.push(subject)) }));
vi.mock("@/lib/founding/tokens", () => ({ hashInviteToken: () => "h".repeat(64) }));
vi.mock("@/lib/vendor-journey/server", () => ({
  draftByToken: vi.fn(async () => found),
  draftsDb: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => (rpcCalls.push({ fn, args }), rpcResult),
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ gte: async () => ({ count: 0 }) }) }) }) }),
  }),
  logDraftEvent: vi.fn(async (_id: string, action: string) => void events.push(action)),
  inviteStateByToken: vi.fn(async () => inviteState),
  setDraftCookie: vi.fn(),
}));

const { declineClaim } = await import("@/lib/actions/claim-flow");
const form = (reason: string) => {
  const f = new FormData();
  f.set("reason", reason);
  return f;
};

beforeEach(() => {
  rpcCalls.length = 0;
  events.length = 0;
  admins.length = 0;
  funnel.length = 0;
  rpcResult = { data: true, error: null };
  inviteState = null;
  found = {
    row: { id: "d1", origin: "assisted", claimed_at: null, prepared_basis: "draft_first_invite" },
    draft: { businessName: "Ivy Floral & Co" },
    tokenHash: "h".repeat(64),
  };
});

describe("draft-first invite", () => {
  it.each(["not_mine", "not_interested"])("%s deletes it and adds do-not-contact through the database", async (reason) => {
    expect(await declineClaim("tok", null, form(reason))).toEqual({ done: "removed" });
    expect(rpcCalls).toEqual([{ fn: "decline_draft_first_invite", args: { p_token_hash: "h".repeat(64), p_reason: expect.any(String) } }]);
    expect(funnel).toEqual(["claim_declined"]);
    expect(admins).toEqual(["A draft-first invite was declined"]);
    expect(events).toEqual([]); // the database logs it
  });
  it("a second press (already cancelled) says the same, without another email", async () => {
    rpcResult = { data: false, error: null };
    expect(await declineClaim("tok", null, form("not_interested"))).toEqual({ done: "removed" });
    expect(admins).toEqual([]);
  });
  it("a database error asks them to try again", async () => {
    rpcResult = { data: null, error: { message: "boom" } };
    expect((await declineClaim("tok", null, form("not_mine")))?.error).toMatch(/try again/);
  });
  it("'I use a different email' is refused (no owner email to correct; never re-prepared as owner-yes)", async () => {
    expect((await declineClaim("tok", null, form("wrong_email")))?.error).toBeTruthy();
    expect(rpcCalls).toEqual([]);
    expect(events).toEqual([]);
  });
  it("an EXPIRED invite can still be deleted", async () => {
    found = null;
    inviteState = { id: "d1", state: "expired", businessName: "Ivy Floral & Co", preparedBasis: "draft_first_invite" };
    expect(await declineClaim("tok", null, form("not_interested"))).toEqual({ done: "removed" });
    expect(rpcCalls.map((c) => c.fn)).toEqual(["decline_draft_first_invite"]);
    expect(admins).toEqual(["A draft-first invite was declined"]);
  });
  it("an expired owner-yes draft is not deleted from the page", async () => {
    found = null;
    inviteState = { id: "d1", state: "expired", businessName: "Yes Studio", preparedBasis: "owner_yes" };
    expect(await declineClaim("tok", null, form("not_interested"))).toEqual({ done: "declined" });
    expect(rpcCalls).toEqual([]);
  });
  it("'Something's wrong' is a report, not a delete", async () => {
    expect(await declineClaim("tok", null, form("wrong_details"))).toEqual({ done: "reported" });
    expect(rpcCalls).toEqual([]);
  });
});

describe("owner-yes draft", () => {
  it("'Not interested' still goes to staff first (nothing deleted automatically)", async () => {
    found!.row.prepared_basis = "owner_yes";
    expect(await declineClaim("tok", null, form("not_interested"))).toEqual({ done: "declined" });
    expect(rpcCalls).toEqual([]);
    expect(events).toEqual(["removal_requested"]);
  });
});
