import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashQuoteLinkToken } from "@/lib/quote-link-token";
import { isQuoteLinkToken, quoteLinkDisplayStatus, type QuoteLinkDisplayStatus } from "@/lib/quote-links";
import type { ClaimedQuoteState } from "@/lib/quote-link-claimed";

// Reads for quote links (migration 20261209090000). vendor_quote_links and
// vendor_quote_link_pilot are service-role only, so every read goes through
// here with the admin client, after the caller has been checked (owner,
// admin with MFA, or the holder of the secret link).

export type QuoteLinkRow = {
  id: string;
  vendor_id: string;
  vendor_user_id: string;
  customer_first_name: string | null;
  event_type: string;
  event_date: string;
  suburb: string;
  estimated_guests: number;
  estimated_hours: number | null;
  quoted_amount: number;
  coverage_hours: number | null;
  travel_fee_cents: number | null;
  inclusions: string[];
  delivery_days: number | null;
  deposit_cents: number | null;
  cancellation_terms: string | null;
  service_description: string | null;
  vendor_note: string | null;
  status: "active" | "claimed" | "withdrawn" | "expired";
  first_viewed_at: string | null;
  view_count: number;
  claimed_at: string | null;
  claimed_by: string | null;
  quote_request_id: string | null;
  expires_at: string;
  created_at: string;
};

export const QUOTE_LINK_COLUMNS =
  "id, vendor_id, vendor_user_id, customer_first_name, event_type, event_date, suburb, estimated_guests, estimated_hours, quoted_amount, coverage_hours, travel_fee_cents, inclusions, delivery_days, deposit_cents, cancellation_terms, service_description, vendor_note, status, first_viewed_at, view_count, claimed_at, claimed_by, quote_request_id, expires_at, created_at";

/** The service-role client, untyped for these tables (not in the generated types yet). */
export function quoteLinksDb(): SupabaseClient | null {
  return createAdminClient() as unknown as SupabaseClient | null;
}

/** Public listing details a quote page may show (never contact details). */
export type QuoteLinkVendor = {
  id: string;
  name: string;
  avatar_url: string | null;
  service_type: string | null;
  city: string | null;
  status: string | null;
  is_demo: boolean | null;
};

/** The link a token points at, whatever its state, with its listing's public details. */
export async function quoteLinkByToken(token: unknown): Promise<{ link: QuoteLinkRow; vendor: QuoteLinkVendor | null } | null> {
  if (!isQuoteLinkToken(token)) return null;
  const db = quoteLinksDb();
  if (!db) return null;
  const { data } = await db.from("vendor_quote_links").select(QUOTE_LINK_COLUMNS).eq("token_hash", hashQuoteLinkToken(token)).maybeSingle();
  const link = data as QuoteLinkRow | null;
  if (!link) return null;
  const { data: vendor } = await db
    .from("service_providers")
    .select("id, name, avatar_url, service_type, city, status, is_demo")
    .eq("id", link.vendor_id)
    .maybeSingle();
  return { link, vendor: (vendor as QuoteLinkVendor | null) ?? null };
}

/**
 * The quote request a claimed link created (status, booking, expiry). Callers
 * must first check the signed-in user is the link's claimed_by.
 */
export async function claimedQuoteState(quoteRequestId: string | null): Promise<ClaimedQuoteState> {
  if (!quoteRequestId) return null;
  const db = quoteLinksDb();
  if (!db) return null;
  const { data } = await db.from("quote_requests").select("status, booking_id, expires_at").eq("id", quoteRequestId).maybeSingle();
  return (data as ClaimedQuoteState) ?? null;
}

export async function isQuoteLinkPilot(vendorId: string): Promise<boolean> {
  const db = quoteLinksDb();
  if (!db) return false;
  const { data } = await db.from("vendor_quote_link_pilot").select("vendor_id").eq("vendor_id", vendorId).maybeSingle();
  return !!data;
}

/** Every listing in the pilot (admin pages only). */
export async function quoteLinkPilotIds(): Promise<Set<string>> {
  const db = quoteLinksDb();
  if (!db) return new Set();
  const { data } = await db.from("vendor_quote_link_pilot").select("vendor_id");
  return new Set(((data ?? []) as { vendor_id: string }[]).map((r) => r.vendor_id));
}

export type VendorQuoteLink = QuoteLinkRow & { display: QuoteLinkDisplayStatus };

/** A vendor's links (newest first, last 90 days), with how each one is going. Callers check ownership first. */
export async function quoteLinksForVendor(vendorIds: string[]): Promise<VendorQuoteLink[]> {
  const db = quoteLinksDb();
  if (!db || vendorIds.length === 0) return [];
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const { data } = await db
    .from("vendor_quote_links")
    .select(QUOTE_LINK_COLUMNS)
    .in("vendor_id", vendorIds)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(50);
  const links = (data ?? []) as QuoteLinkRow[];

  const quoteIds = links.map((l) => l.quote_request_id).filter((id): id is string => !!id);
  const quotes = new Map<string, { status: string; booking_id: string | null }>();
  const bookings = new Map<string, string>();
  if (quoteIds.length) {
    const { data: qs } = await db.from("quote_requests").select("id, status, booking_id").in("id", quoteIds);
    for (const q of (qs ?? []) as { id: string; status: string; booking_id: string | null }[]) quotes.set(q.id, q);
    const bookingIds = [...quotes.values()].map((q) => q.booking_id).filter((id): id is string => !!id);
    if (bookingIds.length) {
      const { data: bs } = await db.from("bookings").select("id, status").in("id", bookingIds);
      for (const b of (bs ?? []) as { id: string; status: string }[]) bookings.set(b.id, b.status);
    }
  }
  const now = new Date();
  return links.map((l) => {
    const q = l.quote_request_id ? quotes.get(l.quote_request_id) : undefined;
    const booking_status = q?.booking_id ? (bookings.get(q.booking_id) ?? null) : null;
    return { ...l, display: quoteLinkDisplayStatus({ ...l, quote_status: q?.status ?? null, booking_status }, now) };
  });
}
