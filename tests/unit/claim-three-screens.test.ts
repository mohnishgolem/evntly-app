import { beforeEach, describe, expect, it, vi } from "vitest";

// Workstream B, PR 4: three-screen claim (review → sign in → confirm & save),
// save before ABN, ABN on the finish page.
const redirect = vi.fn((path: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { path });
});
let signedIn: { id: string; email: string } | null = null;
let ownListing: Record<string, unknown> | null = { id: "sp-1" };
const updates: Record<string, unknown>[] = [];
const funnel: string[] = [];
let found: { row: Record<string, unknown> } | null = null;

vi.mock("next/navigation", () => ({ redirect: (p: string) => redirect(p) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/funnel-events", () => ({ recordFunnelEvent: vi.fn(async (e: string) => void funnel.push(e)) }));
vi.mock("@/lib/vendor-journey/server", () => ({
  draftByToken: vi.fn(async () => found),
  draftsDb: () => ({ from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) }),
  logDraftEvent: vi.fn(),
  setDraftCookie: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: signedIn } }), signOut: vi.fn() },
    rpc: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: ownListing }) }) }) }),
    from: () => ({ update: (row: Record<string, unknown>) => ({ eq: async () => (updates.push(row), { error: null }) }) }),
  }),
}));

process.env.CLAIM_THREE_SCREENS = "on";
process.env.PASSWORDLESS_VENDOR_SIGNIN = "on";
const { confirmClaimLink, saveListingAbn } = await import("@/lib/actions/claim-flow");
const { maskEmail, lockedEmailHint, claimSaveBeforeAbn } = await import("@/lib/vendor-journey/paths");
const { completionSteps } = await import("@/lib/listing-completion");

const to = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { path?: string }).path ?? null;
  }
};

beforeEach(() => {
  signedIn = null;
  ownListing = { id: "sp-1" };
  updates.length = 0;
  funnel.length = 0;
  found = { row: { id: "d1", origin: "assisted", claim_opened_at: null } };
});

describe("screen 1 → 2: 'Looks right: save it as mine'", () => {
  it("puts the draft on this browser and goes straight to sign-in", async () => {
    expect(await to(confirmClaimLink("tok"))).toBe("/become-a-vendor/sign-in");
    expect(funnel).toEqual(["claim_link_opened", "claim_started"]);
  });
  it("a signed-in owner goes straight to confirm & save", async () => {
    signedIn = { id: "u1", email: "jo@studio.example" };
    expect(await to(confirmClaimLink("tok"))).toBe("/become-a-vendor/save");
  });
  it("with the three-screen flag off, 'save it' falls back to the builder review", async () => {
    process.env.CLAIM_THREE_SCREENS = "";
    expect(await to(confirmClaimLink("tok"))).toBe("/become-a-vendor/start?review=1");
    process.env.CLAIM_THREE_SCREENS = "on";
  });
  it("an expired or self-built draft's link shows the expired page", async () => {
    found = null;
    expect(await to(confirmClaimLink("tok"))).toBe("/become-a-vendor?link=expired");
    found = { row: { id: "d2", origin: "self", claim_opened_at: null } };
    expect(await to(confirmClaimLink("tok"))).toBe("/become-a-vendor?link=expired");
  });
});

describe("ABN on the finish page", () => {
  it("saves a valid ABN (digits only) to the caller's own listing", async () => {
    signedIn = { id: "u1", email: "jo@studio.example" };
    expect(await saveListingAbn("sp-1", { abn: "53 004 085 616", gstRegistered: true, phone: " 0400 000 000 " })).toEqual({ ok: true });
    expect(updates).toEqual([{ abn: "53004085616", gst_registered: true, phone: "0400 000 000" }]);
  });
  it("refuses a bad ABN, someone else's listing, or no session", async () => {
    signedIn = { id: "u1", email: "jo@studio.example" };
    expect((await saveListingAbn("sp-1", { abn: "12345678901", gstRegistered: false }))?.error).toMatch(/valid ABN/);
    ownListing = null;
    expect((await saveListingAbn("sp-2", { abn: "53004085616", gstRegistered: false }))?.error).toMatch(/not found/);
    signedIn = null;
    expect((await saveListingAbn("sp-1", { abn: "53004085616", gstRegistered: false }))?.error).toMatch(/Log in/);
    expect(updates).toEqual([]);
  });
  it("the checklist never blocks on the ABN: it's optional and can be added later", () => {
    const missing = completionSteps({ photos: 3, packages: 1, status: "draft", hasAbn: false })[0];
    expect(missing).toMatchObject({ key: "details", done: true });
    expect(missing.detail).toMatch(/ABN optional/);
    expect(completionSteps({ photos: 3, packages: 1, status: "draft" })[0]).toMatchObject({ key: "details", done: true });
  });
});

describe("helpers", () => {
  it("masks the email a prepared listing is tied to: first letter and domain only", () => {
    expect(maskEmail("jo@studio.com.au")).toBe("j***@studio.com.au");
    expect(maskEmail(" Jo.Smith@x.io ")).toBe("J***@x.io");
    expect(maskEmail("a@b.co")).toBe("a***@b.co");
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail("not-an-email")).toBeNull();
    expect(maskEmail("@nolocal.com")).toBeNull();
  });
  it("hints only for an email the owner gave us, on an assisted draft", () => {
    const row = { origin: "assisted", email: "jo@studio.com.au", email_source: "owner_provided" };
    expect(lockedEmailHint(row)).toBe("j***@studio.com.au");
    expect(lockedEmailHint({ ...row, email_source: "published" })).toBeNull();
    expect(lockedEmailHint({ ...row, email_source: null })).toBeNull();
    expect(lockedEmailHint({ ...row, origin: "self" })).toBeNull();
    expect(lockedEmailHint({ ...row, email: null })).toBeNull();
    expect(lockedEmailHint(null)).toBeNull();
  });
  it("never puts the hint on the public claim page or the sign-in page", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["src/app/become-a-vendor/claim/[token]/page.tsx", "src/app/become-a-vendor/sign-in/page.tsx"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/maskEmail|lockedEmailHint/);
    }
  });
  it("the three-screen claim is off until switched on", async () => {
    const { claimThreeScreens } = await import("@/lib/vendor-journey/paths");
    expect(claimThreeScreens({} as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(claimThreeScreens({ CLAIM_THREE_SCREENS: "on" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });
  it("save-before-ABN is off until switched on (after the migration)", () => {
    expect(claimSaveBeforeAbn({} as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(claimSaveBeforeAbn({ CLAIM_SAVE_BEFORE_ABN: "on" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });
});
