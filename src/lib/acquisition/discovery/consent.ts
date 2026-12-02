import type { Candidate, ConsentStatus } from "./types";

// Permission to prepare a claimable draft, from evidence only.
//
// Two different things, never mixed up:
//   * permission to CONTACT (vendor_prospects.consent_basis): a published
//     business address can give inferred consent to email them about their
//     business (Spam Act). That is about messages, not listings.
//   * permission to PREPARE A DRAFT for them to claim: only the owner saying
//     yes to that (a reply, a call, a referral who asked), written down with
//     who, how and when. A published email, a public profile or being on a
//     directory is NEVER that permission.
// Do-not-contact always wins.

export type OutreachNote = { file: string; line: string };

/** Lines in Sai's outreach notes that mention this business (read-only evidence). */
export function notesAbout(c: Pick<Candidate, "businessName" | "instagram">, notes: { file: string; text: string }[]): OutreachNote[] {
  const needles = [c.businessName.trim().toLowerCase(), (c.instagram ?? "").replace(/^@/, "").trim().toLowerCase()].filter((s) => s.length >= 4);
  if (!needles.length) return [];
  const out: OutreachNote[] = [];
  for (const n of notes) {
    for (const line of n.text.split("\n")) {
      const l = line.toLowerCase();
      if (needles.some((s) => l.includes(s))) out.push({ file: n.file, line: line.trim().slice(0, 300) });
    }
  }
  return out.slice(0, 8);
}

const SAID_NO = /\b(not interested|no thanks|no thank you|unsubscribe|unsubscribed|please stop|declined|do[- ]not[- ]contact|dnc)\b/i;
const SAID_YES = /\b(said yes|replied yes|yes,? (please|go ahead|send)|interested|happy for us to|asked (us )?to prepare)\b/i;

export function consentStatus(c: Candidate, notes: OutreachNote[] = [], recorded?: { evidence: string | null; at: string | null }): ConsentStatus {
  const evidence: string[] = [];
  const p = c.prospect;
  if (p) {
    evidence.push(`Prospect record: stage ${p.stage}, consent basis ${p.consent_basis}${p.consent_note ? ` (${p.consent_note})` : ""}${p.replied_at ? `, replied ${p.replied_at.slice(0, 10)}` : ""}`);
    if (p.do_not_contact) {
      return { status: "do_not_contact", summary: "Do not contact. Don't prepare anything.", evidence, canPromote: false };
    }
  }
  for (const n of notes) evidence.push(`${n.file}: ${n.line}`);
  if (notes.some((n) => SAID_NO.test(n.line))) {
    return { status: "do_not_contact", summary: "Outreach notes say they declined or asked not to be contacted. Check, then mark do-not-contact.", evidence, canPromote: false };
  }
  if (recorded?.evidence && recorded.evidence.trim().length >= 10 && recorded.at) {
    return { status: "documented", summary: `Permission recorded ${recorded.at}: ${recorded.evidence}`, evidence, canPromote: true };
  }
  if (c.proposedPermission) {
    evidence.push(`Recovery pack (A1): ${c.proposedPermission}`);
    return {
      status: "none",
      summary: "They said yes to us setting it up (quoted in the evidence). Confirm it and the claim link is prepared in one step.",
      evidence,
      canPromote: false,
    };
  }
  const repliedYes = (p && (p.stage === "interested" || p.consent_basis === "verbal" || p.consent_basis === "referral")) || notes.some((n) => SAID_YES.test(n.line));
  if (repliedYes) {
    return {
      status: "none",
      summary: "They said they're interested. Confirm they're happy for us to prepare a draft, then record who, how and when to unlock the claim link.",
      evidence,
      canPromote: false,
    };
  }
  if (p?.consent_basis === "published_business_address" || c.email) {
    return {
      status: "none",
      summary: "A published business email lets us send one message about Evntly. It is not permission to prepare a listing. Ask first.",
      evidence,
      canPromote: false,
    };
  }
  return { status: "none", summary: "No permission yet. Research only.", evidence, canPromote: false };
}
