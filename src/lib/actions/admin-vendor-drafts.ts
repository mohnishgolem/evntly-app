"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/data/user";
import { SITE_URL } from "@/lib/config";
import { parseDraft } from "@/lib/vendor-journey/draft";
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
//   * duplicates and do-not-contact are refused by the database
//     (prepare_assisted_draft, unique indexes), not just here;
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
  // Where the email came from. Only an email the owner GAVE us proves
  // ownership on its own; one we found published needs an admin check.
  emailSource: z.enum(["owner_provided", "published"]).optional(),
  prospectId: z.union([z.literal(""), z.uuid()]).optional(),
  // For business-email verification only (never used to contact them): the
  // address on their OFFICIAL website and the page it's on. The database
  // decides whether it can be trusted (business_email_trust).
  businessEmail: z.union([z.literal(""), z.email("That business email doesn't look right.").max(254)]).optional(),
  businessEmailEvidenceUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Paste the page link where the email is published." }).max(500)]).optional(),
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
  emailSource?: "owner_provided" | "published";
  prospectId?: string;
  businessEmail?: string;
  businessEmailEvidenceUrl?: string;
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

  const email = parsed.data.email.trim();
  if (email && !parsed.data.emailSource) return { error: "Say where the email came from." };
  const businessEmail = parsed.data.businessEmail?.trim() ?? "";
  const evidence = parsed.data.businessEmailEvidenceUrl?.trim() ?? "";
  if (!!businessEmail !== !!evidence) return { error: "Give the business email and the page it's published on together." };

  // Duplicates (business name, Instagram handle, prospect, existing listing)
  // and do-not-contact are refused by the database, atomically.
  const { token, hash } = newDraftToken();
  const { data: draftId, error } = await db.rpc("prepare_assisted_draft", {
    p_token_hash: hash,
    p_data: draft,
    p_email: email || null,
    p_email_source: email ? parsed.data.emailSource : null,
    p_prospect_id: parsed.data.prospectId || null,
    p_created_by: session.user.id,
    p_permission_note: parsed.data.permissionNote,
    p_permission_at: new Date(parsed.data.permissionDate).toISOString(),
    // Longer than a self-serve draft: owners are busy.
    p_expires_at: draftExpiry(Date.now() + 30 * 86_400_000),
  });
  if (error) {
    if (error.code === "23505") {
      return {
        error: /listing/.test(error.message)
          ? `"${draft.businessName}" already has an Evntly listing. Check Admin → Vendors.`
          : `There's already an open prepared draft for "${draft.businessName}" (same name, Instagram or prospect). Send that link again, or revoke it first.`,
      };
    }
    if (error.code === "P0001") return { error: error.message };
    console.error("[admin-drafts] prepare failed:", error.message);
    return { error: "Couldn't save the draft." };
  }
  if (businessEmail && typeof draftId === "string") {
    const { error: beError } = await db
      .from("vendor_listing_drafts")
      .update({ business_email: businessEmail, business_email_evidence_url: evidence })
      .eq("id", draftId)
      .is("claimed_at", null);
    if (beError) console.error("[admin-drafts] business email not saved:", beError.message);
    else await logDraftEvent(draftId, "edited", session.user.id, `business email recorded from ${evidence}`);
  }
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
    // Rotates the link of an OPEN draft. A revoked draft stays revoked:
    // prepare a new one (which re-runs the duplicate and do-not-contact checks).
    .update({ token_hash: hash, expires_at: draftExpiry(Date.now() + 30 * 86_400_000), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("origin", "assisted")
    .is("claimed_at", null)
    .is("revoked_at", null)
    .select("id");
  if (error || !data?.length) return { error: "Only open, unclaimed drafts get a new link. For a revoked one, prepare a new draft." };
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

const verifySchema = z.object({
  id: z.uuid(),
  channel: z
    .string()
    .trim()
    .min(5, "Say how you confirmed it (e.g. 'hello@studio.com.au is on studio.com.au/contact' or 'confirmed in IG thread with @studio').")
    .max(500),
});

/**
 * email_review claims: the claimant signed in with an email we found
 * published. The admin confirms it's on the business's OWN website (not just
 * a directory) and says where. channel_code claims are confirmed by the
 * claimant typing the code we sent to the business's channel (no admin step).
 */
export async function adminVerifyOwnership(input: { id: string; channel: string }): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const pending = () =>
    db
      .from("vendor_listing_drafts")
      .update({ ownership_verified_at: new Date().toISOString(), ownership_verified_by: session.user.id, ownership_note: parsed.data.channel })
      .eq("id", parsed.data.id)
      .eq("origin", "assisted")
      .not("claimed_at", "is", null)
      .is("ownership_verified_at", null)
      .is("ownership_rejected_at", null);
  // email_review: always an admin check. channel_code: only once the claimant
  // is locked out after 5 wrong codes, confirmed in the business's own thread.
  const { data: a } = await pending().eq("ownership_method", "email_review").select("id");
  const { data: b } = a?.length ? { data: a } : await pending().eq("ownership_method", "channel_code").gte("ownership_attempts", 5).select("id");
  if (!b?.length) return { error: "This claim isn't waiting for an admin check." };
  await logDraftEvent(parsed.data.id, "ownership_verified", session.user.id, parsed.data.channel);
  revalidatePath(PATH);
  return { success: true };
}

/** The admin pasted the code message into the business's own thread. */
export async function adminMarkCodeSent(id: string, channel: string): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const where = channel.trim();
  if (where.length < 5 || where.length > 300) return { error: "Say where you sent it (e.g. 'IG thread with @studio_name')." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data } = await db
    .from("vendor_listing_drafts")
    .update({ ownership_code_sent_at: new Date().toISOString() })
    .eq("id", id)
    .eq("ownership_method", "channel_code")
    .is("ownership_verified_at", null)
    .is("ownership_rejected_at", null)
    .select("id");
  if (!data?.length) return { error: "This claim isn't waiting for a code." };
  await logDraftEvent(id, "code_sent", session.user.id, where);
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
    .is("ownership_rejected_at", null)
    .select("id");
  if (!data?.length) return { error: "This claim isn't waiting for verification." };
  await logDraftEvent(id, "ownership_rejected", session.user.id, reason);
  revalidatePath(PATH);
  return { success: true };
}
