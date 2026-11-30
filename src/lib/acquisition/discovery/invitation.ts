import { categoryLabel } from "@/lib/config";
import type { ResearchPreview } from "./types";

// Draft invitation text for Sai to copy and send himself (never sent from
// here). Trust-first style (.claude/skills/evntly-outreach-drafter and the
// "short messages" feedback): 2–3 short messages, a real person and
// evntlyapp.com, one TRUE detail from their own site, a small question, what
// we'll never ask for, an easy out. The claim link goes only in the message
// AFTER they've said yes, i.e. only once permission is documented.

export type InvitationDraft = { stage: "ask_permission" | "send_claim_link"; messages: string[]; detail: string | null };

/** One specific, evidenced detail. Null when there isn't one (then don't send: research more). */
export function personalDetail(p: Pick<ResearchPreview, "evidence" | "data" | "category">): string | null {
  const events = p.data.eventTypes.map((e) => e.toLowerCase());
  const place = p.data.city;
  const what = p.category ? categoryLabel(p.category).toLowerCase() : null;
  if (what && events.length && place) return `your ${events.slice(0, 2).join(" and ")} ${what} work around ${place}`;
  if (what && events.length) return `your ${events.slice(0, 2).join(" and ")} ${what} work`;
  if (what && place) return `your ${what} work around ${place}`;
  return null;
}

export function invitationDraft(p: Pick<ResearchPreview, "businessName" | "evidence" | "data" | "category" | "consent">, claimLink?: string | null): InvitationDraft {
  const detail = personalDetail(p);
  const name = p.businessName;
  if (claimLink && p.consent.status === "documented") {
    return {
      stage: "send_claim_link",
      detail,
      messages: [
        `Thanks again! Here's the private draft for ${name}: ${claimLink}`,
        "Nothing is public until you've checked it, added your own photos and prices, and pressed submit. Edit anything you like.",
        "We'll never ask for payment or card details. If it's not for you, ignore it and it expires on its own.",
      ],
    };
  }
  return {
    stage: "ask_permission",
    detail,
    messages: [
      `Hi ${name}, I'm Sai, founder of Evntly (evntlyapp.com), a Sydney site where people find vendors for weddings, birthdays and events.`,
      detail ? `I came across ${detail} and thought it would suit customers looking on Evntly.` : "[Add one specific thing from their recent work before sending.]",
      "Would you be open to me setting up a private draft listing you can check and edit before anything goes live? It's free, and we never ask for payment or login details. No worries if not, I won't message again.",
    ],
  };
}
