import "server-only";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashInviteToken, looksLikeInviteToken, newInviteToken } from "@/lib/founding/tokens";
import { parseDraft, type ListingDraft } from "@/lib/vendor-journey/draft";
import { canContinueFromCookie } from "@/lib/vendor-journey/ownership";

// Server side of private listing drafts (public.vendor_listing_drafts,
// migrations 20261130090000 and 20261202090000). Service role only; every
// caller must have proved access first, in one of four ways:
//   1. the httpOnly draft cookie on this browser (set when the draft was
//      first saved, or by a resume/claim link);
//   2. a resume or claim link token (256-bit, only its hash is stored);
//   3. a signed-in account whose VERIFIED email matches the draft's email;
//   4. a signed-in, verified account recorded as the draft's pending owner
//      (pending_user_id): the account created, or signed in, on the browser
//      that held the draft cookie. Self drafts only. This is what lets a
//      vendor who started in Facebook's in-app browser carry on after
//      confirming their email in Mail or Safari (30 Nov 2026).

export const DRAFT_COOKIE = "evntly_vdraft";
const DRAFT_DAYS = 30;

export type DraftRow = {
  id: string;
  origin: "self" | "assisted";
  data: unknown;
  email: string | null;
  permission_note: string | null;
  claim_opened_at: string | null;
  claimed_at: string | null;
  revoked_at: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
  provider_id: string | null;
  prospect_id: string | null;
  email_source: "owner_provided" | "published" | null;
  ownership_method: "email_match" | "email_review" | "channel_code" | null;
  ownership_verified_at: string | null;
  ownership_rejected_at: string | null;
  pending_user_id: string | null;
  source: string | null;
  campaign: string | null;
};

export type StoredDraft = {
  row: DraftRow;
  draft: ListingDraft;
  /** Hash of the link this browser opened it with; null when found by verified email. */
  tokenHash: string | null;
};

/** Who is asking for a draft: the signed-in account, if any. */
export type DraftViewer = { id?: string | null; email?: string | null; emailVerified: boolean };

const COLUMNS =
  "id, origin, data, email, permission_note, claim_opened_at, claimed_at, revoked_at, expires_at, created_at, updated_at, provider_id, pending_user_id, source, campaign, prospect_id, email_source, ownership_method, ownership_verified_at, ownership_rejected_at";

/** The service-role client, untyped for this table (not in generated types yet). */
export function draftsDb(): SupabaseClient | null {
  return createAdminClient() as unknown as SupabaseClient | null;
}

export function isUsable(row: Pick<DraftRow, "claimed_at" | "revoked_at" | "expires_at">, now = Date.now()) {
  return !row.claimed_at && !row.revoked_at && new Date(row.expires_at).getTime() > now;
}

export function draftExpiry(now = Date.now()) {
  return new Date(now + DRAFT_DAYS * 86_400_000).toISOString();
}

/** Invitations our team sends (claim links) last 14 days (Sai, 1 Dec 2026). */
export const INVITE_DAYS = 14;
export function inviteExpiry(now = Date.now()) {
  return new Date(now + INVITE_DAYS * 86_400_000).toISOString();
}

/**
 * The invitation a link points at, whatever its state (claimed, cancelled,
 * expired), so the claim page can say what happened. Never used to claim:
 * draftByToken() is the only way in.
 */
export async function inviteStateByToken(token: string | null | undefined): Promise<
  { id: string; state: "claimed" | "cancelled" | "expired"; businessName: string } | null
> {
  if (!looksLikeInviteToken(token)) return null;
  const db = draftsDb();
  if (!db) return null;
  const { data } = await db.from("vendor_listing_drafts").select("id, origin, data, claimed_at, revoked_at, expires_at").eq("token_hash", hashInviteToken(token)).maybeSingle();
  const row = data as { id: string; origin: string; data: unknown; claimed_at: string | null; revoked_at: string | null; expires_at: string } | null;
  if (!row || row.origin !== "assisted") return null;
  const businessName = parseDraft(row.data).businessName.trim();
  if (row.claimed_at) return { id: row.id, state: "claimed", businessName };
  if (row.revoked_at) return { id: row.id, state: "cancelled", businessName };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { id: row.id, state: "expired", businessName };
  return null;
}

export function newDraftToken() {
  return newInviteToken();
}

export async function setDraftCookie(token: string) {
  (await cookies()).set(DRAFT_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: DRAFT_DAYS * 86_400,
  });
}

export async function clearDraftCookie() {
  (await cookies()).set(DRAFT_COOKIE, "", { path: "/", maxAge: 0 });
}

export async function draftByToken(token: string | null | undefined): Promise<StoredDraft | null> {
  if (!looksLikeInviteToken(token)) return null;
  const db = draftsDb();
  if (!db) return null;
  const { data } = await db.from("vendor_listing_drafts").select(COLUMNS).eq("token_hash", hashInviteToken(token)).maybeSingle();
  const row = data as DraftRow | null;
  return row && isUsable(row) ? { row, draft: parseDraft(row.data), tokenHash: hashInviteToken(token) } : null;
}

/** This browser's draft (from the httpOnly cookie), if it is still open. */
export async function draftFromCookie(): Promise<(StoredDraft & { token: string }) | null> {
  const token = (await cookies()).get(DRAFT_COOKIE)?.value;
  const found = await draftByToken(token);
  return found && token ? { ...found, token } : null;
}

/** The newest open self draft linked to this account (any browser). Verified accounts only. */
export async function draftForAccount(user: DraftViewer): Promise<StoredDraft | null> {
  if (!user.emailVerified || !user.id) return null;
  const db = draftsDb();
  if (!db) return null;
  const { data } = await db
    .from("vendor_listing_drafts")
    .select(COLUMNS)
    .eq("pending_user_id", user.id)
    .eq("origin", "self")
    .is("claimed_at", null)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("updated_at", { ascending: false })
    .limit(1);
  const row = (data?.[0] ?? null) as DraftRow | null;
  return row && row.pending_user_id === user.id && isUsable(row) ? { row, draft: parseDraft(row.data), tokenHash: null } : null;
}

/**
 * The open draft a signed-in vendor should continue: this browser's draft
 * first, else the one linked to their account when it was created (started
 * in another browser, e.g. Facebook's), else the newest one sent to their
 * verified email (a draft started on their phone, or prepared by our team).
 * Assisted drafts are only ever returned for the email the owner gave
 * permission with.
 */
/**
 * `linkToken`: the claim link this very request holds (claim-first, signed
 * in): used instead of the cookie, which the same request has only just set
 * and may not read back. Same bearer rules as the cookie.
 */
export async function pendingDraftFor(user: DraftViewer, linkToken?: string): Promise<(StoredDraft & { via: "claim" | "cookie" | "account" | "email" }) | null> {
  const db = draftsDb();
  // A claim this account already holds (a retry after a lost reply or a
  // failed save): continue it, whatever link or cookie this browser has.
  if (user.id && db) {
    const { data: held } = await db
      .from("vendor_listing_drafts")
      .select(COLUMNS)
      .eq("claimed_by", user.id)
      .is("provider_id", null)
      .not("claimed_at", "is", null)
      // A revoked claim is never resumed (20261208090000).
      .is("revoked_at", null)
      .maybeSingle();
    if (held) return { row: held as DraftRow, draft: parseDraft((held as DraftRow).data), tokenHash: null, via: "claim" };
  }
  const own = linkToken ? await draftByToken(linkToken).then((f) => (f ? { ...f, token: linkToken } : null)) : await draftFromCookie();
  const email = user.email?.trim().toLowerCase() ?? "";
  // The cookie is the draft's bearer credential, as before. Prepared drafts
  // without an email (owner known by Instagram or website) only reach a
  // verified account through the cookie their claim link set; that claim
  // then needs a channel code before approval (ownership.ts).
  if (own && canContinueFromCookie(own.row, { email: user.email, emailVerified: user.emailVerified })) return { ...own, via: "cookie" };
  const linked = await draftForAccount(user);
  if (linked) return { ...linked, via: "account" };
  if (!user.emailVerified || !email || !db) return null;
  const { data } = await db
    .from("vendor_listing_drafts")
    .select(COLUMNS)
    // PostgREST also reads * as a wildcard.
    .ilike("email", email.replace(/[\\%_*]/g, (c) => `\\${c}`))
    .is("claimed_at", null)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("updated_at", { ascending: false })
    .limit(1);
  const row = (data?.[0] ?? null) as DraftRow | null;
  return row ? { row, draft: parseDraft(row.data), tokenHash: null, via: "email" } : null;
}

/**
 * The account just created (or signed in) on this browser becomes the
 * pending owner of this browser's open self draft, so it can be opened from
 * any browser once the email is verified. Never publishes or claims
 * anything; the owner still reviews, adds their ABN and accepts the
 * agreement themselves.
 *
 * A later sign-up on the same browser only replaces the link while the
 * earlier account is still unverified (e.g. a mistyped email that can never
 * be confirmed). Once the linked account has verified its email, the draft
 * stays with it: someone else signing up on a shared device can't move it to
 * their account. Best effort: sign-up must never fail because of it.
 */
export async function linkCookieDraftToAccount(userId: string): Promise<boolean> {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(userId)) return false;
    const own = await draftFromCookie();
    if (!own || own.row.origin !== "self") return false;
    const db = draftsDb();
    if (!db) return false;
    const previous = own.row.pending_user_id;
    if (previous === userId) return true;
    if (previous && (await accountIsVerified(db, previous))) return false;
    let update = db
      .from("vendor_listing_drafts")
      .update({ pending_user_id: userId, pending_at: new Date().toISOString() })
      .eq("id", own.row.id)
      .eq("origin", "self")
      .is("claimed_at", null);
    // Only replace the link we checked, so a concurrent verified link wins.
    update = previous ? update.eq("pending_user_id", previous) : update.is("pending_user_id", null);
    const { error } = await update;
    if (error) {
      console.error("[vendor-journey] could not link draft to account:", error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[vendor-journey] could not link draft to account:", e instanceof Error ? e.message : e);
    return false;
  }
}

/** Whether an account has confirmed its email. Errors count as verified (fail safe: don't move the draft). */
async function accountIsVerified(db: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await db.auth.admin.getUserById(userId);
    if (error) return !/not.?found/i.test(error.message);
    return !!data.user?.email_confirmed_at;
  } catch {
    return true;
  }
}

export function resumePath(token: string) {
  return `/become-a-vendor/resume/${token}`;
}

export function claimPath(token: string) {
  return `/become-a-vendor/claim/${token}`;
}

export const looksLikeDraftToken = looksLikeInviteToken;

export type DraftEventAction =
  | "prepared"
  | "edited"
  | "link_issued"
  | "link_revoked"
  | "link_opened"
  | "claimed"
  | "claim_resumed"
  | "claim_released"
  | "listing_linked"
  | "code_sent"
  | "code_failed"
  | "ownership_verified"
  | "ownership_rejected"
  | "removal_requested"
  | "link_requested"
  // Pilot measurement (20261210090000): page loads by people vs link
  // previews, and the admin copying a link vs confirming it was sent.
  | "link_viewed"
  | "link_previewed"
  | "link_copied"
  | "link_sent";

/** Audit log (vendor_listing_draft_events). Never blocks the action it records. */
export async function logDraftEvent(draftId: string, action: DraftEventAction, actorUserId: string | null, note?: string) {
  const db = draftsDb();
  if (!db) return;
  const { error } = await db
    .from("vendor_listing_draft_events")
    .insert({ draft_id: draftId, action, actor_user_id: actorUserId, note: note?.slice(0, 500) ?? null });
  if (error) console.error("[drafts] audit log failed:", error.message);
}

/**
 * What our team prepared for a listing claimed from an assisted draft (ABN
 * candidate, prepared packages), for the owner's finish page. Read with the
 * service role, so callers must have checked the listing is the caller's own.
 */
export async function preparedDraftForProvider(providerId: string): Promise<ListingDraft | null> {
  const db = draftsDb();
  if (!db) return null;
  const { data } = await db
    .from("vendor_listing_drafts")
    .select("data")
    .eq("provider_id", providerId)
    .eq("origin", "assisted")
    .maybeSingle();
  return data ? parseDraft((data as { data: unknown }).data) : null;
}

/** The ownership state of the assisted draft a listing was claimed from, if any. */
export async function claimOwnershipForProvider(providerId: string) {
  const db = draftsDb();
  if (!db) return null;
  const { data } = await db
    .from("vendor_listing_drafts")
    // Never the code: it's sent to the business's channel, not shown to the claimant.
    .select("id, ownership_method, ownership_verified_at, ownership_rejected_at, ownership_attempts, ownership_code_sent_at")
    .eq("provider_id", providerId)
    .eq("origin", "assisted")
    .maybeSingle();
  return (data ?? null) as
    | (Pick<DraftRow, "id" | "ownership_method" | "ownership_verified_at" | "ownership_rejected_at"> & { ownership_attempts: number; ownership_code_sent_at: string | null })
    | null;
}

/**
 * The masked trusted business email a claimant may verify with, or null when
 * the option is off or the address isn't trusted (the database decides:
 * business_email_trust, migration 20261205090000).
 */
export async function trustedBusinessEmailFor(draftId: string): Promise<string | null> {
  const { businessEmailVerifyEnabled, maskEmail } = await import("@/lib/vendor-journey/business-email");
  if (!businessEmailVerifyEnabled()) return null;
  const db = draftsDb();
  if (!db) return null;
  const [{ data: t }, { data: d }] = await Promise.all([
    db.rpc("business_email_trust", { p_draft_id: draftId }),
    db.from("vendor_listing_drafts").select("business_email").eq("id", draftId).maybeSingle(),
  ]);
  const trusted = (t as { trusted: boolean }[] | null)?.[0]?.trusted === true;
  const email = (d as { business_email: string | null } | null)?.business_email;
  return trusted && email ? maskEmail(email) : null;
}
