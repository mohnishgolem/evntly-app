"use client";

import { useActionState, useEffect, useRef } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { claimQuoteLink, recordQuoteLinkView, type ClaimQuoteLinkState } from "@/lib/actions/quote-links";

/**
 * Accept or save a quote from /q/<token>, for a signed-in customer. Both are
 * POSTs (server actions); opening the page never changes anything.
 */
export function QuoteLinkActions({
  token,
  vendorName,
  signUpHref,
  acceptBy,
}: {
  token: string;
  vendorName: string;
  signUpHref: string;
  /** The link's accept-by date, already formatted (a saved quote keeps it). */
  acceptBy: string;
}) {
  const [accepted, accept, accepting] = useActionState<ClaimQuoteLinkState>(() => claimQuoteLink(token, { accept: true }), null);
  const [saved, save, saving] = useActionState<ClaimQuoteLinkState>(() => claimQuoteLink(token, { accept: false }), null);
  const state = accepted ?? saved;
  const pending = accepting || saving;

  // The session ended between loading the page and tapping: sign in again.
  useEffect(() => {
    if (state?.signIn) window.location.assign(signUpHref);
  }, [state?.signIn, signUpHref]);

  if (state?.done) {
    return (
      <div role="status" className="rounded-2xl border border-success/30 bg-success/5 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <CheckCircle2 className="size-5 text-success" aria-hidden />
          {state.done === "accepted" ? "Quote accepted" : "Saved to your account"}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {state.done === "accepted"
            ? `We've sent ${vendorName} your booking request. They'll confirm it, and you can message them on Evntly in the meantime.`
            : `You'll find it in Quotes, next to any others. You can accept it until ${acceptBy}.`}
        </p>
        <Button className="mt-3" size="lg" nativeButton={false} render={<a href={state.done === "accepted" ? "/dashboard/bookings" : "/dashboard/quotes"} />}>
          {state.done === "accepted" ? "See your booking" : "See your quotes"}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <form action={accept}>
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {accepting && <Loader2 className="animate-spin" aria-hidden />} Accept and request booking
        </Button>
      </form>
      <form action={save}>
        <Button type="submit" size="lg" variant="raised" className="w-full" disabled={pending}>
          {saving && <Loader2 className="animate-spin" aria-hidden />} Save to my account
        </Button>
      </form>
      {state?.error && (
        <p role="alert" className="text-sm text-destructive-text">
          {state.error}
          {state.openRequest && (
            <>
              {" "}
              <a href="/dashboard/quotes" className="font-medium underline underline-offset-2">
                Open Quotes
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** Counts this as a customer opening the link: once per page load, from a real browser (a POST). */
export function QuoteLinkViewBeacon({ token }: { token: string }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void recordQuoteLinkView(token).catch(() => {});
  }, [token]);
  return null;
}
