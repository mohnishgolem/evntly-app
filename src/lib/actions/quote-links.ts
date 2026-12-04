"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { quoteParticipantEmail } from "@/lib/supabase/admin";
import { notify, formatEventDate, formatAmount } from "@/lib/email";
import { checkRateLimit, clientIpFrom, RATE_LIMIT_ERROR } from "@/lib/rate-limit";
import { quoteLinkSchema, type QuoteLinkInput } from "@/lib/quote-schemas";
import { hashQuoteLinkToken, newQuoteLinkToken } from "@/lib/quote-link-token";
import {
  ELIGIBILITY_MESSAGE,
  canSendQuoteLinks,
  customerFirstName,
  isPreviewRequest,
  isQuoteLinkToken,
  quoteLinkUrl,
  quoteLinksMode,
  suggestedQuoteMessage,
} from "@/lib/quote-links";
import { isQuoteLinkPilot, quoteLinksDb } from "@/lib/data/quote-links";
import { acceptQuote } from "@/lib/actions/quotes";

// "Send an Evntly quote" links (docs/product/vendor-quote-link.md). Vendors
// create and withdraw links from Quotes; a signed-in customer saves
// (claims) or accepts one from /q/<token>. The table is service-role only:
// every read and write is here, after checking the session.

const DASHBOARD = "/vendor-dashboard/quotes";
const LINKS_PER_DAY = 20;

export type CreateQuoteLinkState = { error?: string; url?: string; message?: string; id?: string } | null;

async function signedInUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Vendor: create a link. The URL is returned once; only its hash is stored. */
export async function createQuoteLink(vendorId: string, input: QuoteLinkInput): Promise<CreateQuoteLinkState> {
  const mode = quoteLinksMode();
  if (mode === "off") return { error: ELIGIBILITY_MESSAGE.off };
  const { supabase, user } = await signedInUser();
  if (!user) return { error: "Please log in again." };
  if (typeof vendorId !== "string" || !vendorId) return { error: "Pick your listing." };

  const parsed = quoteLinkSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the quote details." };

  // Only the caller's own listing (my_service_providers runs as them).
  const { data: listing } = await supabase.rpc("my_service_providers").select("id, status, is_demo").eq("id", vendorId).maybeSingle();
  if (!listing) return { error: "That isn't your listing." };
  const eligible = canSendQuoteLinks(mode, listing, mode === "pilot" ? await isQuoteLinkPilot(vendorId) : false);
  if (!eligible.ok) return { error: ELIGIBILITY_MESSAGE[eligible.reason] };

  const db = quoteLinksDb();
  if (!db) return { error: "Quote links aren't available right now." };
  // 20 a day per vendor account (not per listing, so extra listings don't
  // raise it). The database count is the backstop and fails closed.
  if (!(await checkRateLimit("quoteLinkVendor", user.id))) return { error: RATE_LIMIT_ERROR };
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count, error: countError } = await db
    .from("vendor_quote_links")
    .select("id", { count: "exact", head: true })
    .eq("vendor_user_id", user.id)
    .gte("created_at", since);
  if (countError || count == null) {
    if (countError) console.error("[quote-links] daily count failed:", countError.message);
    return { error: "Couldn't create the link just now. Please try again in a minute." };
  }
  if (count >= LINKS_PER_DAY) return { error: `You can send up to ${LINKS_PER_DAY} quote links a day. Try again tomorrow.` };

  const { event, reply, note, customerFirstName } = parsed.data;
  const cents = (n: number | null) => (n == null ? null : Math.round(n * 100));
  const { token, hash } = newQuoteLinkToken();
  const { data: row, error } = await db
    .from("vendor_quote_links")
    .insert({
      vendor_id: vendorId,
      vendor_user_id: user.id,
      token_hash: hash,
      customer_first_name: customerFirstName || null,
      event_type: event.eventType,
      event_date: event.eventDate,
      suburb: event.location,
      estimated_guests: event.estimatedGuests,
      estimated_hours: event.estimatedHours ?? null,
      quoted_amount: Math.round(reply.amount * 100) / 100,
      coverage_hours: reply.coverageHours,
      travel_fee_cents: cents(reply.travelFee),
      inclusions: reply.inclusions,
      delivery_days: reply.deliveryDays,
      deposit_cents: cents(reply.deposit),
      cancellation_terms: reply.cancellationTerms || null,
      service_description: reply.description || null,
      vendor_note: note.trim() || null,
    })
    .select("id")
    .single();
  if (error || !row) {
    if (error) console.error("[quote-links] create failed:", error.message);
    return { error: /tomorrow/.test(error?.message ?? "") ? "Pick an event date from tomorrow onwards." : "Couldn't create the link. Please try again." };
  }

  revalidatePath(DASHBOARD);
  const url = quoteLinkUrl(token);
  return { id: (row as { id: string }).id, url, message: suggestedQuoteMessage(customerFirstName, url) };
}

/** Vendor: withdraw an active link (owner only). */
export async function withdrawQuoteLink(linkId: string): Promise<{ error?: string; success?: boolean }> {
  if (quoteLinksMode() === "off") return { error: ELIGIBILITY_MESSAGE.off };
  const { supabase, user } = await signedInUser();
  if (!user) return { error: "Please log in again." };
  if (typeof linkId !== "string" || !/^[0-9a-f-]{36}$/.test(linkId)) return { error: "Link not found." };
  const db = quoteLinksDb();
  if (!db) return { error: "Quote links aren't available right now." };

  const { data } = await db.from("vendor_quote_links").select("id, vendor_id, status").eq("id", linkId).maybeSingle();
  const link = data as { id: string; vendor_id: string; status: string } | null;
  if (!link) return { error: "Link not found." };
  const { data: own } = await supabase.rpc("my_service_providers").select("id").eq("id", link.vendor_id).maybeSingle();
  if (!own) return { error: "Link not found." };
  if (link.status !== "active") return { error: "Only an active link can be withdrawn." };

  const { data: updated, error } = await db.from("vendor_quote_links").update({ status: "withdrawn" }).eq("id", linkId).eq("status", "active").select("id");
  if (error || !updated?.length) return { error: "Couldn't withdraw it. Refresh and try again." };
  revalidatePath(DASHBOARD);
  return { success: true };
}

export type ClaimQuoteLinkState = { error?: string; done?: "saved" | "accepted"; signIn?: boolean; openRequest?: boolean } | null;

const CLAIM_ERRORS: Record<string, string> = {
  not_found: "This quote link doesn't work. Ask the vendor to send it again.",
  taken: "This quote has already been saved to another account. Ask the vendor for a new link.",
  withdrawn: "This quote has been withdrawn.",
  expired: "This quote has expired. Ask the vendor for a new one.",
  event_passed: "The event date for this quote has passed.",
  unavailable: "This vendor isn't taking bookings through Evntly right now.",
  own_listing: "This is your own quote, so you can't save or accept it. Send the link to your customer.",
  unverified: "Confirm your email first, then open the link again.",
  legal_required: "Please accept Evntly's updated terms first (you'll see them when you refresh), then try again.",
  open_request:
    "You already have an open request with this vendor for that date. You'll find it in Quotes; cancel it there first if you'd rather save this one.",
};

/**
 * Customer (signed in; a POST from the quote page): save the quote to their
 * account, and with `accept` accept it straight away through the existing
 * accept_quote. Single use: a second account can't claim it.
 */
export async function claimQuoteLink(token: string, opts: { accept: boolean }): Promise<ClaimQuoteLinkState> {
  if (quoteLinksMode() === "off") return { error: CLAIM_ERRORS.not_found };
  if (!isQuoteLinkToken(token)) return { error: CLAIM_ERRORS.not_found };
  const { user } = await signedInUser();
  if (!user) return { signIn: true };
  if (!(await checkRateLimit("quoteUser", user.id))) return { error: RATE_LIMIT_ERROR };

  const db = quoteLinksDb();
  if (!db) return { error: "Quotes aren't available right now. Please try again soon." };
  const { data, error } = await db.rpc("claim_vendor_quote_link", { p_token_hash: hashQuoteLinkToken(token), p_customer: user.id });
  if (error) {
    // fill_quote_request_vendor's own refusals (dates, availability) are written for people.
    console.error("[quote-links] claim failed:", error.message);
    return { error: /isn't|can't|available/i.test(error.message) ? error.message : "Couldn't save this quote. Please try again." };
  }
  const result = (Array.isArray(data) ? data[0] : data) as { result: string; quote_request_id: string | null } | null;
  if (!result || (result.result !== "claimed" && result.result !== "already_yours") || !result.quote_request_id) {
    const code = result?.result ?? "not_found";
    return { error: CLAIM_ERRORS[code] ?? CLAIM_ERRORS.not_found, ...(code === "open_request" ? { openRequest: true } : {}) };
  }
  const quoteId = result.quote_request_id;

  if (result.result === "claimed" && !opts.accept) await notifySaved(quoteId, customerFirstName(user.user_metadata));
  revalidatePath("/dashboard/quotes");
  if (!opts.accept) return { done: "saved" };

  // The existing accept: accept_quote (as the customer) creates the booking,
  // and the vendor gets the usual "Your quote was accepted" email.
  const accepted = await acceptQuote(quoteId);
  if (accepted?.error) return { error: `Your quote is saved in Quotes, but we couldn't accept it: ${accepted.error}` };
  return { done: "accepted" };
}

async function notifySaved(quoteId: string, name: string) {
  const db = quoteLinksDb();
  const { data } = db ? await db.from("quote_requests").select("event_type, event_date, quoted_amount, expires_at").eq("id", quoteId).maybeSingle() : { data: null };
  const q = data as { event_type: string | null; event_date: string; quoted_amount: number | null; expires_at: string | null } | null;
  if (!q) return;
  const until = q.expires_at
    ? new Date(q.expires_at).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "long", year: "numeric" })
    : null;
  notify({
    category: "quotes",
    to: (await quoteParticipantEmail(quoteId, "vendor_email")) ?? "",
    subject: `${name} saved your quote`,
    heading: `${name} saved your quote`,
    lines: [
      `${name} opened the ${formatAmount(q.quoted_amount)} quote you sent for the ${q.event_type?.toLowerCase() ?? "event"} on ${formatEventDate(q.event_date)} and saved it to their Evntly account.`,
      `They can accept it until ${until ?? "it expires"}. You'll get an email if they do.`,
    ],
    cta: { label: "See your quotes", path: DASHBOARD },
  });
}

/**
 * The quote page's view beacon (a POST after the page has loaded in a real
 * browser). Opening the page itself never writes anything. Preview bots,
 * crawlers and the vendor's own views aren't counted.
 */
export async function recordQuoteLinkView(token: string): Promise<void> {
  if (quoteLinksMode() === "off" || !isQuoteLinkToken(token)) return;
  const h = await headers();
  if (isPreviewRequest("POST", h.get("user-agent"))) return;
  if (!(await checkRateLimit("pageViewIp", clientIpFrom(h)))) return;
  const db = quoteLinksDb();
  if (!db) return;
  const hash = hashQuoteLinkToken(token);
  const { user } = await signedInUser();
  if (user) {
    const { data } = await db.from("vendor_quote_links").select("vendor_user_id").eq("token_hash", hash).maybeSingle();
    if ((data as { vendor_user_id: string } | null)?.vendor_user_id === user.id) return;
  }
  await db.rpc("record_vendor_quote_link_view", { p_token_hash: hash });
}
