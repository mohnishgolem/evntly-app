import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearQuoteDraft, emailHash, readQuoteDraft, readQuoteDraftContact, saveQuoteDraft } from "@/lib/quote-draft";

// A guest's unsent quote details in this browser: gone once stale, and only
// brought back for the account that typed them.
const store = new Map<string, string>();
const localStorageFake = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
vi.stubGlobal("window", {});
vi.stubGlobal("localStorage", localStorageFake);

const VENDOR = "0b5f8a2e-6c1d-4e7f-9a3b-2c4d6e8f0a1b";
const KEY = `evntly_quote_draft:${VENDOR}`;
const draft = { eventDate: "2027-03-06", eventType: "Wedding", location: "Bondi", estimatedGuests: 80, budgetRange: "$1,000–2,500", details: "" };

beforeEach(() => store.clear());

describe("emailHash", () => {
  it("is a sha256 of the trimmed, lowercased address", async () => {
    expect(await emailHash(" Sam@Example.com ")).toBe(await emailHash("sam@example.com"));
    expect(await emailHash("sam@example.com")).toMatch(/^[0-9a-f]{64}$/);
    expect(await emailHash("sam@example.com")).not.toBe(await emailHash("jo@example.com"));
  });
});

describe("quote drafts", () => {
  it("never stores the address itself", async () => {
    await saveQuoteDraft(VENDOR, draft, "sam@example.com");
    expect(store.get(KEY)).not.toContain("sam");
  });

  it("comes back for the same account", async () => {
    await saveQuoteDraft(VENDOR, draft, "Sam@example.com");
    expect(readQuoteDraft(VENDOR, await emailHash("sam@example.com"))).toEqual(draft);
  });

  it("isn't shown to a different account on this browser", async () => {
    await saveQuoteDraft(VENDOR, draft, "sam@example.com");
    expect(readQuoteDraft(VENDOR, await emailHash("jo@example.com"))).toBeNull();
    expect(readQuoteDraft(VENDOR, null)).toBeNull();
  });

  it("a draft saved without an address (the sign-up path) still comes back", async () => {
    await saveQuoteDraft(VENDOR, draft);
    expect(readQuoteDraft(VENDOR, await emailHash("jo@example.com"))).toEqual(draft);
  });

  it("is removed once it's more than a day old", async () => {
    store.set(KEY, JSON.stringify({ at: Date.now() - 25 * 60 * 60 * 1000, draft }));
    expect(readQuoteDraft(VENDOR, null)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("is removed when unreadable", () => {
    store.set(KEY, "{not json");
    expect(readQuoteDraft(VENDOR, null)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it("clears", async () => {
    await saveQuoteDraft(VENDOR, draft);
    clearQuoteDraft(VENDOR);
    expect(store.has(KEY)).toBe(false);
  });

  it("keeps the typed name and marketing choice for that address only", async () => {
    await saveQuoteDraft(VENDOR, draft, "sam@example.com", { firstName: " Sam ", marketingOptIn: true });
    expect(readQuoteDraftContact(VENDOR, await emailHash("sam@example.com"))).toEqual({ firstName: "Sam", marketingOptIn: true });
    expect(readQuoteDraftContact(VENDOR, await emailHash("jo@example.com"))).toBeNull();
    await saveQuoteDraft(VENDOR, draft);
    expect(readQuoteDraftContact(VENDOR, null)).toBeNull();
  });
});
