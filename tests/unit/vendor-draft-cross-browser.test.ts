import { beforeEach, describe, expect, it, vi } from "vitest";

// A draft built in one browser (Facebook's in-app browser) must still be
// there after its owner signs up, confirms their email in another browser
// (Mail, Safari, Gmail) and logs in there (production, 25–30 Nov 2026).
// Runs the real server actions against an in-memory vendor_listing_drafts
// table and one cookie jar per "browser".

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const rowsOf = (t: string) => (tables[t] ??= []);
let seq = 0;

/** Enough of supabase-js's query builder for these actions, with the migration's checks. */
function memDb() {
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row | Row[] | null = null;
    let order: { col: string; asc: boolean } | null = null;
    let limit = Infinity;
    let returning = false;
    const run = () => {
      const all = rowsOf(table);
      if (op === "insert") {
        const now = new Date().toISOString();
        for (const p of Array.isArray(payload) ? payload : [payload!]) {
          all.push({
            ...(table === "vendor_listing_drafts"
              ? { origin: "self", email: null, claimed_at: null, claimed_by: null, revoked_at: null, provider_id: null, pending_user_id: null, claim_opened_at: null, source: null, campaign: null }
              : {}),
            id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
            created_at: now,
            updated_at: now,
            ...p,
          });
        }
        return { data: null, error: null };
      }
      let matched = all.filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        const next = matched.map((r) => ({ ...r, ...(payload as Row) }));
        // vendor_listing_drafts_pending_self_only (20261202090000)
        if (table === "vendor_listing_drafts" && next.some((r) => r.pending_user_id && r.origin !== "self")) {
          return { data: null, error: { message: "violates check constraint vendor_listing_drafts_pending_self_only" } };
        }
        matched.forEach((r, i) => Object.assign(r, next[i]));
        return { data: returning ? matched : null, error: null };
      }
      if (order) {
        const { col, asc } = order;
        matched = [...matched].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
      }
      return { data: matched.slice(0, limit), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => ((returning = op !== "select"), b),
      insert: (p: Row | Row[]) => ((op = "insert"), (payload = p), b),
      update: (p: Row) => ((op = "update"), (payload = p), b),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
      is: (c: string, v: null) => (filters.push((r) => (r[c] ?? null) === v), b),
      gt: (c: string, v: string) => (filters.push((r) => String(r[c]) > v), b),
      gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
      not: (c: string, o: string, v: unknown) => (filters.push((r) => (o === "is" ? (r[c] ?? null) !== v : r[c] !== v)), b),
      ilike: (c: string, v: string) => (filters.push((r) => String(r[c] ?? "").toLowerCase() === v.replace(/\\/g, "").toLowerCase()), b),
      order: (col: string, o?: { ascending?: boolean }) => ((order = { col, asc: o?.ascending !== false }), b),
      limit: (n: number) => ((limit = n), b),
      maybeSingle: async () => {
        const r = run();
        return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
      },
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return b;
  };
  // auth.admin.getUserById: which accounts have confirmed their email.
  const auth = {
    admin: {
      getUserById: async (id: string) => {
        if (authDown) throw new Error("auth unavailable");
        if (!(id in accountVerified)) return { data: { user: null }, error: { message: "User not found" } };
        return { data: { user: { id, email_confirmed_at: accountVerified[id] ? "2026-11-30T00:15:00Z" : null } }, error: null };
      },
    },
  };
  // reserve_listing_draft (20261201100000), the parts these journeys use: self
  // drafts by link or by the account they were linked to; one claim, once.
  const rpc = async (name: string, a: { p_draft_id: string; p_user_id: string; p_user_email: string; p_token_hash: string | null }) => {
    if (name !== "reserve_listing_draft") return { data: null, error: null };
    const d = rowsOf("vendor_listing_drafts").find((r) => r.id === a.p_draft_id);
    const out = (status: string, provider_id: unknown = null) => ({ data: [{ status, ownership_method: null, provider_id }], error: null });
    if (!d) return out("not_found");
    if (d.claimed_at) return d.claimed_by === a.p_user_id ? (d.provider_id ? out("saved", d.provider_id) : out("resumed")) : out("taken");
    if (d.revoked_at) return out("closed");
    if (a.p_token_hash && a.p_token_hash !== d.token_hash) return out("replaced");
    const em = (a.p_user_email ?? "").toLowerCase();
    if (!a.p_token_hash && String(d.email ?? "").toLowerCase() !== em && !(d.origin === "self" && d.pending_user_id === a.p_user_id)) return out("forbidden");
    if (d.origin === "assisted" && d.email && String(d.email).toLowerCase() !== em) return out("forbidden");
    Object.assign(d, { claimed_by: a.p_user_id, claimed_at: new Date().toISOString() });
    return out("claimed");
  };
  return { from, auth, rpc };
}
const accountVerified: Record<string, boolean> = {};
let authDown = false;

// --- browsers and accounts ---------------------------------------------------
type Jar = Map<string, string>;
const jars: Record<string, Jar> = {};
let jar: Jar = new Map();
function browser(name: string) {
  jar = jars[name] ??= new Map();
}
type User = { id: string; email: string; email_confirmed_at: string | null; user_metadata?: Record<string, unknown> };
let currentUser: User | null = null;
let signUpUser: { id: string; identities: unknown[] } | null = null;

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
let adminOk = true;

const redirect = vi.fn((path: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { path });
});
const foundingClaims: string[] = [];
const createVendorListing = vi.fn(async (_s: unknown, user: { id: string }) => {
  // trg_service_providers_link_claimed_draft: the new listing is linked to the claim this account holds.
  for (const d of rowsOf("vendor_listing_drafts")) if (d.claimed_by === user.id && !d.provider_id) d.provider_id = `listing-of-${user.id}`;
  return { providerId: `listing-of-${user.id}` };
});

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string, o?: { maxAge?: number }) => (o?.maxAge === 0 ? jar.delete(n) : jar.set(n, v)),
    delete: (n: string) => jar.delete(n),
  }),
  headers: async () => new Headers({ origin: "https://evntlyapp.com" }),
}));
vi.mock("next/navigation", () => ({ redirect: (p: string) => redirect(p) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => memDb() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: currentUser } }),
      signUp: async () => ({ data: { user: signUpUser, session: null }, error: null }),
      signInWithPassword: async () => ({ data: { user: currentUser }, error: currentUser ? null : { code: "invalid_credentials" } }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" } }) },
    },
    from: (t: string) => memDb().from(t),
    // Also chainable (rpc(...).select(...).eq(...)), resolving to no rows.
    rpc: (name: string, args: { p_source?: string }) => {
      if (name === "claim_founding_vendor_place") foundingClaims.push(args.p_source ?? "");
      const done = Promise.resolve({ data: null, error: null });
      const chain: Record<string, unknown> = new Proxy(
        {},
        { get: (_t, k) => (k === "then" ? done.then.bind(done) : () => chain) },
      );
      return chain;
    },
  }),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true, clientIp: async () => "1.2.3.4", RATE_LIMIT_ERROR: "Too many attempts." }));
vi.mock("@/lib/vendor-listing-create", () => ({ createVendorListing: (...a: [unknown, { id: string }]) => createVendorListing(...a) }));
vi.mock("@/lib/vendor-journey/assist", () => ({ assistListing: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/signup-consents", () => ({ recordSignupConsents: vi.fn() }));
vi.mock("@/lib/meta-capi", () => ({ recordVendorRegistration: vi.fn() }));
vi.mock("@/lib/share-funnel", () => ({ recordShareAccount: vi.fn() }));
vi.mock("@/lib/data/user", () => ({
  getAdminSession: async () => (adminOk ? { session: { user: { id: ADMIN } }, admin: true, mfa: "ok" } : { session: null, admin: false, mfa: "none" }),
}));

const journey = await import("@/lib/actions/vendor-journey");
const { signup, login } = await import("@/lib/actions/auth");
const { adminNewClaimLink } = await import("@/lib/actions/admin-vendor-drafts");
const { pendingDraftFor, DRAFT_COOKIE } = await import("@/lib/vendor-journey/server");
const { CAMPAIGN_COOKIE, SOURCE_COOKIE, campaignFromParams, resolveFoundingTags, sourceFromParams, withFoundingTags } = await import("@/lib/founding/sources");

// --- helpers -----------------------------------------------------------------
const complete = {
  serviceType: "photographer",
  businessName: "Harbourlight Photography",
  city: "Mosman",
  eventTypes: ["Wedding"],
  pricingModel: "from",
  basePrice: 900,
  packages: [{ name: "Half day", description: "", price: 900, includedHours: 4, inclusions: [], approved: true }],
};
const saveForm = { abn: "51824753556", gstRegistered: false, acceptedVendorAgreement: true, phone: "", photoHelp: false };
const verified = (id: string, email: string): User => ({ id, email, email_confirmed_at: "2026-11-30T00:15:00Z", user_metadata: { role: "vendor" } });
const drafts = () => rowsOf("vendor_listing_drafts");
const events = (name: string) => rowsOf("funnel_events").filter((e) => e.event === name);
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
async function redirectedTo(p: Promise<unknown>): Promise<string | null> {
  try {
    const r = await p;
    if (process.env.DEBUG_REDIRECT) console.log("no redirect:", JSON.stringify(r));
    return null;
  } catch (e) {
    if (process.env.DEBUG_REDIRECT && !(e as { path?: string }).path) console.log("threw:", (e as Error).message);
    return (e as { path?: string }).path ?? null;
  }
}
async function signUpHere(id: string, email: string) {
  signUpUser = { id, identities: [{}] };
  return signup(
    null,
    form({ fullName: "Jess Vendor", email, password: "a-long-password", role: "vendor", agreedToTerms: "on", agreedToVendorAgreement: "on" })
  );
}

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  for (const k of Object.keys(jars)) delete jars[k];
  for (const k of Object.keys(accountVerified)) delete accountVerified[k];
  authDown = false;
  currentUser = null;
  signUpUser = null;
  adminOk = true;
  foundingClaims.length = 0;
  redirect.mockClear();
  createVendorListing.mockClear();
});

// -----------------------------------------------------------------------------
describe("draft saved in browser A, account made there, first login in browser B", () => {
  it("links the draft to the new account and lets that account save it from browser B", async () => {
    // Browser A (Facebook in-app): came from a group post; the campaign cookie got lost,
    // but the builder URL carries the tags.
    browser("A");
    jar.set(SOURCE_COOKIE, "facebook_group");
    const res = await journey.saveListingDraft(complete, "visitor-abcdef12", { src: "facebook_group", utm_content: "grp1130_swf" });
    expect(res).toMatchObject({ ok: true, onServer: true });
    expect(drafts()).toHaveLength(1);
    expect(drafts()[0]).toMatchObject({ origin: "self", source: "facebook_group", campaign: "grp1130_swf", pending_user_id: null });
    expect(jar.has(DRAFT_COOKIE)).toBe(true);
    expect(events("draft_saved")[0]).toMatchObject({ source: "facebook_group", campaign: "grp1130_swf" });

    // Signs up in browser A (email not confirmed yet).
    const signed = await signUpHere(U1, "jess@harbourlight.com.au");
    expect(signed).toMatchObject({ needsEmailConfirmation: true });
    expect(drafts()[0].pending_user_id).toBe(U1);

    // Confirms in Mail/Safari: browser B, no draft cookie, no source cookie.
    browser("B");
    expect(jar.size).toBe(0);
    currentUser = verified(U1, "jess@harbourlight.com.au");
    const found = await pendingDraftFor({ id: U1, email: currentUser.email, emailVerified: true });
    expect(found?.via).toBe("account");
    expect(found?.draft.businessName).toBe("Harbourlight Photography");

    // Editing in browser B updates the same draft rather than starting a copy.
    await journey.saveListingDraft({ ...complete, city: "Manly" }, "visitor-bbbbbbbb");
    expect(drafts()).toHaveLength(1);
    expect((drafts()[0].data as { city: string }).city).toBe("Manly");

    // They save it themselves (ABN + agreement): still a private draft listing.
    expect(await redirectedTo(journey.saveDraftAsListing(saveForm))).toBe("/vendor-dashboard/finish");
    expect(createVendorListing).toHaveBeenCalledTimes(1);
    expect(createVendorListing.mock.calls[0][1]).toMatchObject({ id: U1 });
    expect(drafts()[0]).toMatchObject({ claimed_by: U1, provider_id: `listing-of-${U1}` });
    // Attribution survives the browser switch: from the draft, not "direct".
    expect(foundingClaims).toEqual(["facebook_group"]);
    expect(events("listing_created")[0]).toMatchObject({ source: "facebook_group", campaign: "grp1130_swf" });
  });

  it("saves the draft without an ABN: it's optional and can be added later", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    await signUpHere(U1, "jess@harbourlight.com.au");
    currentUser = verified(U1, "jess@harbourlight.com.au");
    // A wrong one is still refused before anything is saved.
    expect(await journey.saveDraftAsListing({ ...saveForm, abn: "12345678901" })).toEqual({ error: expect.stringMatching(/ABN isn't valid/) });
    expect(createVendorListing).not.toHaveBeenCalled();
    // Blank is fine.
    expect(await redirectedTo(journey.saveDraftAsListing({ ...saveForm, abn: "" }))).toBe("/vendor-dashboard/finish");
    expect((createVendorListing.mock.calls[0] as unknown[])[2]).toMatchObject({ abn: "" });
  });

  it("needs a verified email before the draft opens on another browser", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    await signUpHere(U1, "jess@harbourlight.com.au");
    browser("B");
    currentUser = { ...verified(U1, "jess@harbourlight.com.au"), email_confirmed_at: null };
    expect(await pendingDraftFor({ id: U1, email: currentUser.email, emailVerified: false })).toBeNull();
    expect(await journey.saveDraftAsListing(saveForm)).toEqual({ error: expect.stringMatching(/Confirm your email/) });
  });

  it("also links on password login in the draft's browser", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    currentUser = verified(U3, "sam@studio.com.au");
    await redirectedTo(login(null, form({ email: "sam@studio.com.au", password: "right horse battery" })));
    expect(drafts()[0].pending_user_id).toBe(U3);
  });
});

describe("another account cannot claim it", () => {
  it("finds nothing for a different verified account on another browser", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    await signUpHere(U1, "jess@harbourlight.com.au");

    browser("C");
    currentUser = verified(U2, "someone@else.com.au");
    expect(await pendingDraftFor({ id: U2, email: currentUser.email, emailVerified: true })).toBeNull();
    expect(await journey.saveDraftAsListing(saveForm)).toEqual({ error: expect.stringMatching(/couldn't find your draft/) });
    expect(createVendorListing).not.toHaveBeenCalled();
    expect(drafts()[0]).toMatchObject({ claimed_at: null, pending_user_id: U1 });

    // Editing from browser C makes C's own new draft; U1's is untouched.
    await journey.saveListingDraft({ ...complete, businessName: "Not Jess" }, "visitor-cccccccc");
    expect(drafts()).toHaveLength(2);
    expect((drafts()[0].data as { businessName: string }).businessName).toBe("Harbourlight Photography");
    expect(drafts()[1].pending_user_id).toBe(U2);
  });

  it("never links an assisted draft to an account (only its verified email can claim it)", async () => {
    browser("A");
    const { linkCookieDraftToAccount, newDraftToken } = await import("@/lib/vendor-journey/server");
    const { token, hash } = newDraftToken();
    drafts().push({
      id: "assisted-1", token_hash: hash, origin: "assisted", data: complete, email: "jo@studio.com.au", claimed_at: null, revoked_at: null,
      pending_user_id: null, expires_at: new Date(Date.now() + 86_400_000).toISOString(), updated_at: new Date().toISOString(),
    });
    jar.set(DRAFT_COOKIE, token);
    expect(await linkCookieDraftToAccount(U2)).toBe(false);
    expect(drafts()[0].pending_user_id).toBeNull();
    currentUser = verified(U2, "someone@else.com.au");
    expect(await pendingDraftFor({ id: U2, email: currentUser.email, emailVerified: true })).toBeNull();
  });

  it("a later sign-up on a shared browser can't move a verified owner's draft to another account", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    await signUpHere(U1, "jess@harbourlight.com.au");
    accountVerified[U1] = true; // Jess confirmed their email
    await signUpHere(U2, "someone@else.com.au");
    expect(drafts()[0].pending_user_id).toBe(U1);
    currentUser = verified(U2, "someone@else.com.au");
    browser("C");
    expect(await pendingDraftFor({ id: U2, email: currentUser.email, emailVerified: true })).toBeNull();
  });

  it("a mistyped first email (never confirmed) can be fixed by signing up again on the same browser", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    await signUpHere(U1, "jess@harbourlihgt.com.au"); // typo, can never be confirmed
    accountVerified[U1] = false;
    await signUpHere(U2, "jess@harbourlight.com.au");
    expect(drafts()[0].pending_user_id).toBe(U2);
  });

  it("keeps the existing link if it can't check the earlier account (fails safe)", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    await signUpHere(U1, "jess@harbourlight.com.au");
    authDown = true;
    await signUpHere(U2, "someone@else.com.au");
    expect(drafts()[0].pending_user_id).toBe(U1);
  });

  it("can't be claimed twice", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    await signUpHere(U1, "jess@harbourlight.com.au");
    browser("B");
    currentUser = verified(U1, "jess@harbourlight.com.au");
    await redirectedTo(journey.saveDraftAsListing(saveForm));
    expect(await pendingDraftFor({ id: U1, email: currentUser.email, emailVerified: true })).toBeNull();
  });
});

describe("admin claim link for a self draft", () => {
  it("makes a one-time link that opens the vendor's own draft on a new browser, recorded like assisted links", async () => {
    // An orphaned draft from before this fix: no email, no account linked.
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    const id = drafts()[0].id as string;
    const oldHash = drafts()[0].token_hash;

    const res = await adminNewClaimLink(id);
    expect(res?.success).toBe(true);
    const link = new URL(res!.link!);
    expect(link.pathname).toMatch(/^\/become-a-vendor\/claim\/[A-Za-z0-9_-]+$/);
    expect(drafts()[0]).toMatchObject({ claim_link_by: ADMIN, pending_user_id: null });
    expect(drafts()[0].claim_link_at).toBeTruthy();
    expect(drafts()[0].token_hash).not.toBe(oldHash);
    // Nothing is sent automatically: no email row, no funnel "link sent".
    const { sendEmail } = await import("@/lib/email");
    expect(sendEmail).not.toHaveBeenCalled();

    // The vendor opens it in a new browser, then signs up there and saves.
    browser("D");
    const token = link.pathname.split("/").pop()!;
    expect(await redirectedTo(journey.openClaimLink(token))).toBe("/become-a-vendor/start?review=1");
    expect(jar.has(DRAFT_COOKIE)).toBe(true);
    expect(drafts()[0].claim_opened_at).toBeTruthy();
    await signUpHere(U3, "sam@studio.com.au");
    expect(drafts()[0].pending_user_id).toBe(U3);
    currentUser = verified(U3, "sam@studio.com.au");
    expect(await redirectedTo(journey.saveDraftAsListing(saveForm))).toBe("/vendor-dashboard/finish");
    expect(drafts()[0].claimed_by).toBe(U3);

    // The old browser's cookie no longer opens it.
    browser("A");
    currentUser = null;
    const { draftFromCookie } = await import("@/lib/vendor-journey/server");
    expect(await draftFromCookie()).toBeNull();
  });

  it("refuses non-admins and claimed drafts", async () => {
    browser("A");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    const id = drafts()[0].id as string;
    adminOk = false;
    expect(await adminNewClaimLink(id)).toEqual({ error: "Not authorized." });
    adminOk = true;
    drafts()[0].claimed_at = new Date().toISOString();
    expect((await adminNewClaimLink(id))?.error).toMatch(/Only open, unclaimed drafts/);
  });
});

describe("campaign tag from utm_content", () => {
  it("reads the tag from /become-a-vendor links, including ones pasted with trailing punctuation", () => {
    const params = { src: "facebook_group", utm_content: "grp1130_swf" };
    expect(sourceFromParams(params)).toBe("facebook_group");
    expect(campaignFromParams(params)).toBe("grp1130_swf");
    expect(campaignFromParams({ utm_content: "grp1130_swf." })).toBe("grp1130_swf");
    expect(campaignFromParams({ utm_content: "GRP1130_SWF)" })).toBe("grp1130_swf");
    expect(campaignFromParams({ utm_content: "grp1130_swf​" })).toBe("grp1130_swf");
    expect(sourceFromParams({ src: "facebook_group." })).toBe("facebook_group");
    // Still rejects anything that isn't a tag.
    expect(campaignFromParams({ utm_content: "<script>" })).toBeNull();
    expect(campaignFromParams({ utm_content: "a".repeat(41) })).toBeNull();
  });

  it("keeps the tags on the landing page's link to the builder", () => {
    expect(withFoundingTags("/become-a-vendor/start", { source: "facebook_group", campaign: "grp1130_swf" })).toBe(
      "/become-a-vendor/start?src=facebook_group&utm_content=grp1130_swf"
    );
    expect(withFoundingTags("/become-a-vendor/start", { source: null })).toBe("/become-a-vendor/start");
    expect(withFoundingTags("/become-a-vendor/start", { source: "direct", campaign: "bad tag!" })).toBe("/become-a-vendor/start?src=direct");
  });

  it("prefers the page's tags over the cookie, and never pairs a new source with an old campaign", () => {
    const cookie = { source: "instagram_bio" as const, campaign: "reel-a-1117" };
    expect(resolveFoundingTags({ source: "facebook_group", campaign: "grp1130_swf" }, cookie)).toEqual({ source: "facebook_group", campaign: "grp1130_swf" });
    expect(resolveFoundingTags({ source: "facebook_group", campaign: null }, cookie)).toEqual({ source: "facebook_group", campaign: null });
    expect(resolveFoundingTags(null, cookie)).toEqual(cookie);
  });

  it("stores the campaign on the draft from the cookie when the builder URL has no tags", async () => {
    browser("A");
    jar.set(SOURCE_COOKIE, "facebook_group");
    jar.set(CAMPAIGN_COOKIE, "grp1130_swf");
    await journey.saveListingDraft(complete, "visitor-abcdef12");
    expect(drafts()[0]).toMatchObject({ source: "facebook_group", campaign: "grp1130_swf" });
  });
});
