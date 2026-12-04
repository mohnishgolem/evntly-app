"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { respondToQuote } from "@/lib/actions/quotes";
import { QuoteReplyFields, toQuoteReply, useQuoteReplyForm } from "@/components/quote-reply-fields";

// The vendor's reply: a total price, plus the details customers compare
// quotes on (QuoteReplyFields). Only the price is required.
export function VendorQuoteResponse({ quoteId, estimatedHours }: { quoteId: string; estimatedHours?: number | null }) {
  const router = useRouter();
  const { form, set } = useQuoteReplyForm(estimatedHours);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function send() {
    setError(null);
    const parsed = toQuoteReply(form);
    if ("error" in parsed) return setError(parsed.error);
    startTransition(async () => {
      const res = await respondToQuote(quoteId, "quote", parsed.reply, form.note);
      if (res?.error) setError(res.error);
      else router.refresh();
    });
  }

  function decline() {
    setError(null);
    startTransition(async () => {
      const res = await respondToQuote(quoteId, "decline", null, form.note);
      if (res?.error) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-secondary p-3 sm:p-4">
      <QuoteReplyFields idPrefix={quoteId} form={form} set={set} />

      <Textarea rows={2} placeholder="Message to the customer (optional)" value={form.note} onChange={set("note")} />
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="lg" disabled={pending || !form.amount} onClick={send}>
          {pending && <Loader2 className="animate-spin" aria-hidden />} Send quote
        </Button>
        {confirmDecline ? (
          <>
            <span className="text-sm">Decline this request?</span>
            <Button size="lg" variant="outline" disabled={pending} onClick={decline}>
              Decline
            </Button>
            <Button size="lg" variant="ghost" disabled={pending} onClick={() => setConfirmDecline(false)}>
              Keep
            </Button>
          </>
        ) : (
          <Button size="lg" variant="ghost" disabled={pending} onClick={() => setConfirmDecline(true)}>
            Decline
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Your quote stays open for the customer for 7 days, or until the event.</p>
    </div>
  );
}
