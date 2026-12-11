// What the Founding Vendor pages say about payments. Follows the live
// payments switch (getPaymentsStatus), like /how-it-works, so the page never
// says "switched off" while online payments are on, or the reverse.
// Fees aren't mentioned here: FEE_SUMMARY (lib/vendor-terms) owns that.

/** The FAQ answer to "How do payments work?". */
export function paymentsFaqAnswer(paymentsEnabled: boolean): string {
  return paymentsEnabled
    ? "Customers can pay online through Evntly on some bookings, and you're paid out to your bank. Otherwise customers pay you directly, on the terms in your quote. The booking page shows which applies."
    : "Online payments are switched off during the beta. Customers pay vendors directly, on the terms in your quote.";
}

/** The one-sentence intro under the page heading. */
export function whatEvntlyIs(city: string, paymentsEnabled: boolean): string {
  const base = `A new ${city} marketplace where people planning events find vendors and send quote requests.`;
  return paymentsEnabled ? `${base} Customers pay online or pay you directly.` : `${base} Customers pay you directly.`;
}

/** The note under "What you'll need" on the claim page. */
export function claimPaymentsNote(paymentsEnabled: boolean): string {
  return paymentsEnabled ? "" : " Online payments are switched off during the beta.";
}
