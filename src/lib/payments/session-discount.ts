import { isDiscountKind, type DiscountKind } from "./discounts";
import { LAUNCH_OFFER_CENTS } from "./launch-offer";

/**
 * The discount a session was opened with, or null if its metadata doesn't
 * make sense. Sessions from before discount codes carry only
 * launch_offer_cents.
 */
export function sessionDiscountOf(
  session: { metadata?: Record<string, string> | null },
  m: { discount_cents?: number | null; discount_kind?: string | null; discount_code_id?: string | null }
): { cents: number; kind: DiscountKind | null; codeId: string | null } | null {
  const md = session.metadata ?? {};
  let cents: number;
  let kind: string | null;
  if (md.discount_cents != null) {
    cents = Number(md.discount_cents);
    kind = md.discount_kind ?? null;
  } else if (md.launch_offer_cents != null) {
    cents = Number(md.launch_offer_cents);
    kind = "launch_offer";
  } else {
    cents = m.discount_cents ?? 0;
    kind = m.discount_kind ?? (cents > 0 ? "launch_offer" : null);
  }
  if (!Number.isInteger(cents) || cents < 0) return null;
  if (cents === 0) return { cents: 0, kind: null, codeId: null };
  if (!isDiscountKind(kind)) return null;
  if (kind === "launch_offer" && cents !== LAUNCH_OFFER_CENTS) return null;
  const codeId = kind === "code" ? (md.discount_code_id ?? (md.discount_cents == null ? m.discount_code_id : null) ?? null) : null;
  if (kind === "code" && !codeId) return null;
  return { cents, kind, codeId };
}
