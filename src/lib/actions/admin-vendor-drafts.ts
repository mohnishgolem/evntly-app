"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/data/user";
import { SITE_URL } from "@/lib/config";
import { parseDraft } from "@/lib/vendor-journey/draft";
import { CLAIM_FIRST_PILOT } from "@/lib/vendor-journey/paths";
import { claimPath, inviteExpiry, draftsDb, logDraftEvent, newDraftToken } from "@/lib/vendor-journey/server";
import { newOwnershipCode } from "@/lib/vendor-journey/ownership";
import { hashInviteToken } from "@/lib/founding/tokens";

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
//     listing can't be approved until they type the code an admin pasted
//     into the business's OWN thread (never into the claim link);
//   * duplicates and do-not-contact are refused by the database
//     (prepare_assisted_draft, unique indexes), not just here;
//   * every action is written to vendor_listing_draft_events;
//   * nothing is sent from here. The admin copies the link and sends it
//     themselves, so every first contact stays personal and approved
//     (also for a vendor's own stranded draft: see adminNewClaimLink);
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
  // Put this invitation in the claim-first pilot (CLAIM_FIRST=pilot).
  pilot: z.boolean().optional(),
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
  pilot?: boolean;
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
    p_expires_at: inviteExpiry(),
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
  if (parsed.data.pilot && typeof draftId === "string") {
    await db.from("vendor_listing_drafts").update({ campaign: CLAIM_FIRST_PILOT }).eq("id", draftId);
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

// Draft-first invites (Sai, 7 Dec 2026): the private draft is prepared BEFORE
// the owner is asked, and the claim link goes in the first message. Narrower
// than an owner-yes draft on purpose:
//   * linked to a prospect (dedupe, do-not-contact and outreach history in one
//     place) and to the public page where the business publishes the contact
//     route we'll use (their Instagram, Facebook page or website contact page);
//   * no owner email (nobody gave us one): ownership is always proven with a
//     code sent to the business's own channel, or its official-site email;
//   * always in the claim-first pilot (one tick + emailed code, which works
//     inside Instagram and Facebook's in-app browsers);
//   * "Not for me" on the claim page cancels it at once and adds the business
//     to do-not-contact (decline_draft_first_invite);
//   * unclaimed invites are deleted when cancelled or expired (14 days).
const draftFirstSchema = z.object({
  prospectId: z.uuid("Paste the prospect ID from Admin → Beta Vendors."),
  contactBasisUrl: z.url({ protocol: /^https?$/, error: "Paste the page where they publish the contact route you'll use." }).max(500),
  basisNote: z
    .string()
    .trim()
    .min(10, "Say where you'll send it and why that route is open (e.g. 'IG DM to @ivyfloral; bio says DM for enquiries').")
    .max(800),
  businessEmail: z.union([z.literal(""), z.email("That business email doesn't look right.").max(254)]).optional(),
  businessEmailEvidenceUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Paste the page link where the email is published." }).max(500)]).optional(),
  confirmVerified: z.literal(true, { error: "Confirm everything in the draft comes from their own public pages." }),
});

export async function adminCreateDraftFirstInvite(input: {
  draft: unknown;
  prospectId: string;
  contactBasisUrl: string;
  basisNote: string;
  businessEmail?: string;
  businessEmailEvidenceUrl?: string;
  confirmVerified: boolean;
}): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = draftFirstSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const draft = parseDraft(input.draft);
  if (!draft.serviceType || draft.businessName.trim().length < 2) return { error: "Add at least the category and business name." };
  const businessEmail = parsed.data.businessEmail?.trim() ?? "";
  const evidence = parsed.data.businessEmailEvidenceUrl?.trim() ?? "";
  if (!!businessEmail !== !!evidence) return { error: "Give the business email and the page it's published on together." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };

  const { token, hash } = newDraftToken();
  const { data: draftId, error } = await db.rpc("prepare_draft_first_invite", {
    p_token_hash: hash,
    p_data: draft,
    p_prospect_id: parsed.data.prospectId,
    p_created_by: session.user.id,
    p_basis_note: parsed.data.basisNote,
    p_contact_basis_url: parsed.data.contactBasisUrl.trim(),
    p_expires_at: inviteExpiry(),
  });
  if (error) {
    if (error.code === "23505") {
      return {
        error: /listing/.test(error.message)
          ? `"${draft.businessName}" already has an Evntly listing. Check Admin → Vendors.`
          : `There's already an open prepared draft for "${draft.businessName}" (same name, Instagram or prospect). Send that link again, or revoke it first.`,
      };
    }
    if (error.code === "P0001" || error.code === "22023") return { error: error.message };
    console.error("[admin-drafts] draft-first prepare failed:", error.message);
    return { error: "Couldn't save the draft." };
  }
  if (typeof draftId === "string") {
    const { error: tagError } = await db.from("vendor_listing_drafts").update({ campaign: CLAIM_FIRST_PILOT }).eq("id", draftId);
    if (tagError) {
      // The older claim page also handles draft-first invites, but say so.
      console.error("[admin-drafts] claim-first pilot tag not saved:", tagError.message);
      await logDraftEvent(draftId, "edited", session.user.id, "claim-first pilot tag failed; older claim page will be shown");
    }
    if (businessEmail) {
      const { error: beError } = await db
        .from("vendor_listing_drafts")
        .update({ business_email: businessEmail, business_email_evidence_url: evidence })
        .eq("id", draftId)
        .is("claimed_at", null);
      if (beError) console.error("[admin-drafts] business email not saved:", beError.message);
      else await logDraftEvent(draftId, "edited", session.user.id, `business email recorded from ${evidence}`);
    }
  }
  revalidatePath(PATH);
  return { success: true, link: linkFor(token) };
}

const idSchema = z.uuid();

/**
 * A fresh claim link (the old one, and the browser cookie that held it, stop
 * working). Shown once; the admin sends it themselves.
 *
 * Works for drafts the team prepared (assisted) and for a vendor's own
 * unclaimed draft (self), e.g. one left on the Facebook in-app browser when
 * they confirmed their email elsewhere. For a self draft the link replaces
 * any account it was linked to: whoever opens it and saves it with a
 * verified account owns it, so only send it to the person who started it.
 * Who made the link and when is recorded (claim_link_by / claim_link_at).
 */
export async function adminNewClaimLink(id: string): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { token, hash } = newDraftToken();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("vendor_listing_drafts")
    // Rotates the link of an OPEN draft. A revoked draft stays revoked (the
    // database refuses to restore one): prepare a new one, which re-runs the
    // duplicate and do-not-contact checks.
    .update({
      token_hash: hash,
      expires_at: inviteExpiry(),
      updated_at: now,
      claim_link_by: session.user.id,
      claim_link_at: now,
    })
    .eq("id", id)
    .in("origin", ["assisted", "self"])
    .is("claimed_at", null)
    .is("revoked_at", null)
    .select("id, origin");
  if (error || !data?.length) return { error: "Only open, unclaimed drafts get a new link. For a revoked one, prepare a new draft." };
  await logDraftEvent(id, "link_issued", session.user.id, "replaced previous link");
  // A self draft follows the link from now on, not an earlier account.
  if ((data[0] as { origin?: string }).origin === "self") {
    await db.from("vendor_listing_drafts").update({ pending_user_id: null, pending_at: null }).eq("id", id).eq("origin", "self").is("claimed_at", null);
  }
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
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data } = await db
    .from("vendor_listing_drafts")
    .update({ link_sent_at: new Date().toISOString() })
    .eq("id", id)
    .in("origin", ["assisted", "self"])
    .select("id");
  // Only this confirmation counts as "sent"; copying the link is logged separately.
  if (data?.length) await logDraftEvent(id, "link_sent", session.user.id);
  revalidatePath(PATH);
  return { success: true };
}

/**
 * The admin copied a claim link (from the one-time box). Logged as
 * link_copied only: copying is not sending, and never sets link_sent_at.
 * The link itself identifies the draft (by its hash); nothing else is stored.
 */
export async function adminLogLinkCopied(link: string): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const token = link.split("/become-a-vendor/claim/")[1]?.split(/[?#]/)[0] ?? "";
  if (!token) return { error: "Not a claim link." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data } = await db.from("vendor_listing_drafts").select("id").eq("token_hash", hashInviteToken(token)).maybeSingle();
  const id = (data as { id?: string } | null)?.id;
  if (!id) return { error: "Draft not found." };
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await db
    .from("vendor_listing_draft_events")
    .select("id", { count: "exact", head: true })
    .eq("draft_id", id)
    .eq("action", "link_copied")
    .gte("created_at", since);
  if (!count) await logDraftEvent(id, "link_copied", session.user.id);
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

const correctEmailSchema = z.object({
  id: z.uuid(),
  email: z.email("That email doesn't look right.").max(254),
  note: z
    .string()
    .trim()
    .min(10, "Say where the owner confirmed the new email (e.g. 'Messenger, 3 Dec: use jess@studio.com.au').")
    .max(500),
});

/**
 * The owner uses a different email from the one on their invitation (they
 * asked from the claim page, or told us in the chat). Never changed in place
 * (the draft guard forbids it, and the link may have been forwarded): the old
 * link is cancelled and the same prepared draft is prepared again for the new
 * address the OWNER confirmed in our chat, through prepare_assisted_draft, so
 * the duplicate, do-not-contact and ownership rules all run again. The new
 * link is shown once; the admin sends it in the original chat.
 */
export async function adminCorrectOwnerEmail(input: { id: string; email: string; note: string }): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = correctEmailSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data: row } = await db.from("vendor_listing_drafts").select("*").eq("id", parsed.data.id).maybeSingle();
  const old = row as {
    id: string;
    origin: string;
    data: unknown;
    email: string | null;
    prospect_id?: string | null;
    campaign?: string | null;
    permission_note: string | null;
    permission_at: string | null;
    claimed_at: string | null;
    revoked_at: string | null;
    prepared_basis?: string | null;
  } | null;
  if (!old || old.origin !== "assisted") return { error: "Draft not found." };
  // Re-preparing with an email would turn a draft-first invite into an
  // "owner said yes" draft (different claim-page wording, no automatic
  // do-not-contact on "Not for me"). If the owner has replied and given an
  // email, revoke this one and prepare a new draft with "The owner already said yes".
  if (old.prepared_basis === "draft_first_invite") {
    return { error: "This is a draft-first invite. If the owner replied with an email, revoke it and prepare a new draft under \"The owner already said yes\"." };
  }
  if (old.claimed_at) return { error: "This draft has been claimed, so the owner manages their account email now." };
  if (old.revoked_at) return { error: "This draft is cancelled. Prepare a new one with the form." };
  const email = parsed.data.email.trim().toLowerCase();
  if ((old.email ?? "").toLowerCase() === email) return { error: "That's already the email on this draft." };

  // 1. Cancel the old link (only while still open: a claim in between wins).
  const { data: revoked } = await db
    .from("vendor_listing_drafts")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", old.id)
    .is("claimed_at", null)
    .is("revoked_at", null)
    .select("id");
  if (!revoked?.length) return { error: "This draft changed just now (claimed or cancelled). Refresh and check it." };
  await logDraftEvent(old.id, "link_revoked", session.user.id, "owner email corrected; replaced by a new draft");

  // 2. The same draft, prepared again for the confirmed address.
  const { token, hash } = newDraftToken();
  const day = new Date().toISOString().slice(0, 10);
  const { data: newId, error } = await db.rpc("prepare_assisted_draft", {
    p_token_hash: hash,
    p_data: parseDraft(old.data),
    p_email: email,
    p_email_source: "owner_provided",
    p_prospect_id: old.prospect_id ?? null,
    p_created_by: session.user.id,
    p_permission_note: `${old.permission_note ?? ""} | Email corrected ${day}: ${parsed.data.note}`.slice(0, 1000),
    p_permission_at: old.permission_at ?? new Date().toISOString(),
    p_expires_at: inviteExpiry(),
  });
  if (error || typeof newId !== "string") {
    console.error("[admin-drafts] correct email failed:", error?.message);
    revalidatePath(PATH);
    return {
      error: `The old link is cancelled, but the new draft couldn't be prepared${error?.code === "P0001" ? `: ${error.message}` : ""}. Prepare it again with the form below.`,
    };
  }
  if (old.campaign) await db.from("vendor_listing_drafts").update({ campaign: old.campaign }).eq("id", newId);
  await logDraftEvent(newId, "edited", session.user.id, `owner email corrected (replaces draft ${old.id})`);
  revalidatePath(PATH);
  return { success: true, link: linkFor(token) };
}

const verifySchema = z.object({
  id: z.uuid(),
  channel: z
    .string()
    .trim()
    .min(5, "Say how you confirmed it (e.g. 'hello@studio.com.au is on studio.com.au/contact' or 'confirmed in IG thread with @studio').")
    .max(500),
});

type OwnershipAction = "code_sent" | "replace_code" | "verify" | "reject";

/**
 * Every admin ownership decision is ONE database call (admin_ownership_action):
 * the change and its audit event commit together, and the database enforces
 * who may decide what (see migration 20261201100000).
 */
async function ownershipAction(id: string, action: OwnershipAction, note: string, code?: string): Promise<AdminDraftState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (!idSchema.safeParse(id).success) return { error: "Draft not found." };
  const why = note.trim();
  if (why.length < 5 || why.length > 500) return { error: "Add a short note (5–500 characters): where, or why." };
  const db = draftsDb();
  if (!db) return { error: "Not configured." };
  const { data, error } = await db.rpc("admin_ownership_action", {
    p_draft_id: id,
    p_admin: session.user.id,
    p_action: action,
    p_note: why,
    p_code: code ?? null,
  });
  if (error) {
    console.error("[admin-drafts] ownership action failed:", error.message);
    return { error: "That didn't save. Nothing changed; try again." };
  }
  if (data === "wrong_code") return { error: "The code changed since this page loaded. Reload and send the current one." };
  if (data === "expired") return { error: "That code has expired. Press New code and send the new one." };
  if (data !== "done") return { error: "This claim isn't waiting for that step (reload the page)." };
  revalidatePath(PATH);
  return { success: true };
}

/**
 * email_review claims: the claimant signed in with an email we found
 * published. The admin confirms it's on the business's OWN website (not just
 * a directory) and says where. channel_code claims are verified by the
 * claimant typing the code we sent to the business's own thread; an admin
 * can verify one only after the claimant is locked out (5 wrong codes), and
 * only after confirming with the owner in that same thread. A code that
 * ARRIVES from someone in a DM is never proof.
 */
export async function adminVerifyOwnership(input: { id: string; channel: string }): Promise<AdminDraftState> {
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  return ownershipAction(parsed.data.id, "verify", parsed.data.channel);
}

/** The admin pasted THIS code's message into the business's own thread (starts its 72 hours). */
export async function adminMarkCodeSent(id: string, channel: string, code: string): Promise<AdminDraftState> {
  if (channel.trim().length < 5) return { error: "Say where you sent it (e.g. 'IG thread with @studio_name')." };
  return ownershipAction(id, "code_sent", channel, code);
}

/** A fresh code (the old one expired or went to the wrong thread). Resets tries; send the new one. */
export async function adminReplaceOwnershipCode(id: string, reason: string): Promise<AdminDraftState> {
  return ownershipAction(id, "replace_code", reason, newOwnershipCode());
}

/** Not the owner (or can't prove it). The listing stays private and can't be approved. */
export async function adminRejectOwnership(id: string, note: string): Promise<AdminDraftState> {
  return ownershipAction(id, "reject", note);
}
