"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/data/user";
import { SITE_URL } from "@/lib/config";
import { parseDraft } from "@/lib/vendor-journey/draft";
import { codesMatch } from "@/lib/vendor-journey/ownership";
import { claimPath, draftExpiry, draftsDb, logDraftEvent, newDraftToken } from "@/lib/vendor-journey/server";

// Assisted listing drafts: our team prepares a PRIVATE draft for a business
// owner who has said yes to us doing so (in person, by phone, by DM or by
// email), then gives them a claim link to review, edit, verify and approve.
//
// Guardrails:
//   * admins with MFA only;
//   * the owner's permission must be recorded (who, how, when);
//   * the owner's email is optional. With it, only that verified email can
//     claim (ownership proven at claim time). Without it (owners we only know
//     by Instagram or website), any verified account can claim, but the
//     listing can't be approved until they send the code they're shown from
//     the business's own channel and an admin confirms it here;
//   * one open prepared draft per business, and none for a business that
//     already has a listing;
//   * every action is written to vendor_listing_draft_events;
//   * nothing is sent from here. The admin copies the link and sends it
//     themselves, so every first contact stays personal and approved;
//   * a draft is never public. Once claimed it is an ordinary draft listing
//     that the owner submits and an admin approves, as before.

const PATH = "/admin/vendor-drafts";
export type AdminDraftState = { error?: string; link?: string; success?: boolean } | null;

async function requireAdmin() {
  const { session, admin, mfa } = await getAdminSession();
  return admin && mfa === "ok" ? session : null;
}

const createSchema = z.object({
  email: z.union([z.literal(""), z.email("That email doesn't look right. Leave it blank if you only have their Instagram or website.").max(254)]),
  prospectId: z.union([z.literal(""), z.uuid()]).optional(),
  permissionNote: z
    .string()
    .trim()
    .min(10, "Say how the owner gave permission (e.g. 'Phone call with Jess, 24 Nov, happy for us to draft it').")
    .max(1000),
  permissionDate: z.iso.date("Pick the date they gave permission."),
  confirmPermission: z.literal(true, { error: "Confirm the owner said yes to us preparing a draft." }),
});

function linkFor(token: string) {
  return `${SITE_URL}${claimPath(token)}`;
}

export async function adminCreateAssistedDraft(input: {
  draft: unknown;
  email: string;
  prospectId?: string;
  permissionNote: string;
  permissionDate: string;
  confirmPermission: boolean;
}): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const draft = parseDraft(input.draft);
  if (!draft.serviceType || draft.businessName.trim().length < 2) return { error: "Add at least the category and business name." };
  if (new Date(parsed.data.permissionDate).getTime() > Date.now() + 86_400_000) return { error: "The permission date can't be in the future." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };

  const duplicate = await duplicateFor(db, draft.businessName);
  if (duplicate) return { error: duplicate };

  const { token, hash } = newDraftToken();
  const { data: created, error } = await db.from("vendor_listing_drafts").insert({
    token_hash: hash,
    origin: "assisted",
    data: draft,
    email: parsed.data.email.trim() || null,
    prospect_id: parsed.data.prospectId || null,
    created_by: session.user.id,
    permission_note: parsed.data.permissionNote,
    permission_at: new Date(parsed.data.permissionDate).toISOString(),
    // Longer than a self-serve draft: owners are busy.
    expires_at: draftExpiry(Date.now() + 30 * 86_400_000),
  }).select("id").single();
  if (error || !created) {
    console.error("[admin-drafts] insert failed:", error?.message);
    return { error: "Couldn't save the draft." };
  }
  await logDraftEvent(created.id as string, "prepared", session.user.id, parsed.data.email ? "owner email given" : "no email: channel code needed");
  await logDraftEvent(created.id as string, "link_issued", session.user.id);
  revalidatePath(PATH);
  return { success: true, link: linkFor(token) };
}

const idSchema = z.uuid();

/** A fresh claim link (the old one stops working). Shown once. */
export async function adminNewClaimLink(id: string): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { token, hash } = newDraftToken();
  const { data, error } = await db
    .from("vendor_listing_drafts")
    .update({ token_hash: hash, revoked_at: null, expires_at: draftExpiry(Date.now() + 30 * 86_400_000), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("origin", "assisted")
    .is("claimed_at", null)
    .select("id");
  if (error || !data?.length) return { error: "Only unclaimed drafts prepared by the team can get a new link." };
  await logDraftEvent(id, "link_issued", session.user.id, "replaced previous link");
  revalidatePath(PATH);
  return { success: true, link: linkFor(token) };
}

export async function adminUpdateAssistedDraft(id: string, draft: unknown): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data, error } = await db
    .from("vendor_listing_drafts")
    .update({ data: parseDraft(draft), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("origin", "assisted")
    .is("claimed_at", null)
    .select("id");
  if (error || !data?.length) return { error: "This draft has been claimed, so the owner manages it now." };
  await logDraftEvent(id, "edited", session.user.id);
  revalidatePath(PATH);
  return { success: true };
}

/** The admin sent the link themselves (by DM, text or email). Tracking only. */
export async function adminMarkLinkSent(id: string): Promise<AdminDraftState> {
  if (!(await requireAdmin())) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  await db.from("vendor_listing_drafts").update({ link_sent_at: new Date().toISOString() }).eq("id", id).eq("origin", "assisted");
  revalidatePath(PATH);
  return { success: true };
}

/** Owner changed their mind, or the link went to the wrong person. */
export async function adminRevokeDraft(id: string): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data } = await db
    .from("vendor_listing_drafts")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("origin", "assisted")
    .is("claimed_at", null)
    .select("id");
  if (data?.length) await logDraftEvent(id, "link_revoked", session.user.id);
  revalidatePath(PATH);
  return { success: true };
}

type Db = NonNullable<ReturnType<typeof draftsDb>>;

/** One open prepared draft per business; none for a business already listed. */
async function duplicateFor(db: Db, businessName: string): Promise<string | null> {
  const name = businessName.trim();
  // PostgREST also reads * as a wildcard in like patterns.
  const like = name.replace(/[\\%_*]/g, (c) => `\\${c}`);
  const [{ data: drafts }, { data: listings }] = await Promise.all([
    db
      .from("vendor_listing_drafts")
      .select("id")
      .eq("origin", "assisted")
      .ilike("data->>businessName", like)
      .is("claimed_at", null)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .limit(1),
    db.from("service_providers").select("id").ilike("name", like).eq("is_demo", false).limit(20),
  ]);
  // A listing someone claimed from a prepared draft and we rejected as not
  // the owner doesn't count: it stays private and unapprovable, and must not
  // stop us preparing a fresh draft for the real owner.
  let real = listings ?? [];
  if (real.length) {
    const { data: rejected } = await db
      .from("vendor_listing_drafts")
      .select("provider_id")
      .in("provider_id", real.map((l) => l.id as string))
      .not("ownership_rejected_at", "is", null);
    const squatted = new Set((rejected ?? []).map((r) => r.provider_id as string));
    real = real.filter((l) => !squatted.has(l.id as string));
  }
  if (real.length) return `"${name}" already has an Evntly listing. Check Admin → Vendors before preparing another.`;
  if (drafts?.length) return `There's already an open prepared draft for "${name}". Send that link again, or revoke it first.`;
  return null;
}

const verifySchema = z.object({
  id: z.uuid(),
  code: z.string().trim().min(6).max(20),
  channel: z
    .string()
    .trim()
    .min(5, "Say where the code came from (e.g. 'Instagram DM from @studio_name, the account we contacted').")
    .max(500),
});

/**
 * The claimant sent their code from the business's own channel. The admin
 * types the code they received and where it came from; only then can the
 * listing be approved (DB trigger). Check the sender is the business's real
 * account (the one we contacted), not a look-alike.
 */
export async function adminVerifyOwnership(input: { id: string; code: string; channel: string }): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data: row } = await db
    .from("vendor_listing_drafts")
    .select("id, ownership_code, claimed_by")
    .eq("id", parsed.data.id)
    .eq("origin", "assisted")
    .eq("ownership_method", "channel_code")
    .not("claimed_at", "is", null)
    .is("ownership_verified_at", null)
    .is("ownership_rejected_at", null)
    .maybeSingle();
  if (!row) return { error: "This claim isn't waiting for verification." };
  if (!codesMatch(parsed.data.code, row.ownership_code as string | null)) {
    return { error: "That code doesn't match. Don't verify: ask them to send the code shown on their Evntly page, from the business's account." };
  }
  const { data, error } = await db
    .from("vendor_listing_drafts")
    .update({ ownership_verified_at: new Date().toISOString(), ownership_verified_by: session.user.id, ownership_note: parsed.data.channel })
    .eq("id", parsed.data.id)
    // The same claim whose code was checked above, not one made since.
    .eq("ownership_method", "channel_code")
    .eq("ownership_code", row.ownership_code as string)
    .eq("claimed_by", row.claimed_by as string)
    .is("ownership_verified_at", null)
    .is("ownership_rejected_at", null)
    .select("id");
  if (error || !data?.length) return { error: "Couldn't verify. Refresh and try again." };
  await logDraftEvent(parsed.data.id, "ownership_verified", session.user.id, parsed.data.channel);
  revalidatePath(PATH);
  return { success: true };
}

/** Not the owner (or can't prove it). The listing stays private and can't be approved. */
export async function adminRejectOwnership(id: string, note: string): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const reason = note.trim();
  if (reason.length < 5 || reason.length > 500) return { error: "Say why (5–500 characters)." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data } = await db
    .from("vendor_listing_drafts")
    .update({ ownership_rejected_at: new Date().toISOString(), ownership_note: reason })
    .eq("id", id)
    .eq("origin", "assisted")
    .not("claimed_at", "is", null)
    .is("ownership_verified_at", null)
    .select("id");
  if (!data?.length) return { error: "This claim isn't waiting for verification." };
  await logDraftEvent(id, "ownership_rejected", session.user.id, reason);
  revalidatePath(PATH);
  return { success: true };
}
