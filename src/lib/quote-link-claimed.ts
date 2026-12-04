// What /q/<token> tells the customer who claimed the link, from the state of
// the quote request the claim created (after accepting, the page re-renders
// on the server and must not offer to accept again). Pure, so it can be
// unit-tested.

export type ClaimedQuoteState = { status: string; booking_id: string | null; expires_at: string | null } | null;

export type ClaimedQuoteView = {
  kind: "accepted" | "open" | "expired" | "cancelled" | "declined";
  title: string;
  body: string;
  cta: { label: string; href: string };
};

export function claimedQuoteView(
  quote: ClaimedQuoteState,
  vendorName: string,
  opts: { now?: Date; formatDate?: (iso: string) => string } = {}
): ClaimedQuoteView {
  const now = opts.now ?? new Date();
  const quotes = { label: "Open Quotes", href: "/dashboard/quotes" };
  if (quote && (quote.status === "accepted" || quote.booking_id)) {
    return {
      kind: "accepted",
      title: "Quote accepted: your booking request is in",
      body: `${vendorName} will confirm it. You can follow it in Bookings and message them on Evntly in the meantime.`,
      cta: { label: "See your booking", href: "/dashboard/bookings" },
    };
  }
  if (quote?.status === "cancelled") {
    return { kind: "cancelled", title: "You cancelled this quote", body: `If you change your mind, ask ${vendorName} for a new one.`, cta: quotes };
  }
  if (quote?.status === "declined") {
    return { kind: "declined", title: "This quote is no longer available", body: `${vendorName} has closed this quote. You can ask them for a new one.`, cta: quotes };
  }
  const timedOut = !!quote?.expires_at && new Date(quote.expires_at).getTime() <= now.getTime();
  if (quote?.status === "expired" || ((quote?.status === "quoted" || quote?.status === "pending") && timedOut)) {
    return { kind: "expired", title: "This quote has expired", body: `It wasn't accepted in time. Ask ${vendorName} for a new one.`, cta: quotes };
  }
  return {
    kind: "open",
    title: "This quote is in your account",
    body: `You'll find it in Quotes, where you can accept it until ${
      quote?.expires_at && opts.formatDate ? opts.formatDate(quote.expires_at) : "it expires"
    }.`,
    cta: quotes,
  };
}
