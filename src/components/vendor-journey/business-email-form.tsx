"use client";

import { useActionState, useState, useTransition } from "react";
import { Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestBusinessEmailCode, submitBusinessEmailCode, type BusinessEmailState } from "@/lib/actions/vendor-journey";

/** Verify by a code sent to the business email published on the official website. */
export function BusinessEmailForm({ masked }: { masked: string }) {
  const [sent, setSent] = useState<BusinessEmailState>(null);
  const [sending, startSend] = useTransition();
  const [state, action, checking] = useActionState<BusinessEmailState, FormData>(submitBusinessEmailCode, null);
  if (state?.ok) {
    return (
      <p role="status" className="mt-3 text-sm font-medium text-success-text">
        Confirmed. Thanks, it&apos;s your listing.
      </p>
    );
  }
  return (
    <div className="mt-4 rounded-xl bg-secondary p-3">
      <p className="text-sm font-medium">Quicker: verify with your business email</p>
      <p className="mt-0.5 text-xs text-muted-foreground">We&apos;ll email a 6-digit code to {masked}, the address on your website.</p>
      <Button type="button" size="sm" variant="raised" className="mt-2" disabled={sending} onClick={() => startSend(async () => setSent(await requestBusinessEmailCode()))}>
        {sending ? <Loader2 className="animate-spin" aria-hidden /> : <Mail aria-hidden />} {sent?.sent ? "Send a new code" : `Email a code to ${masked}`}
      </Button>
      {sent?.error && (
        <p role="alert" className="mt-2 text-xs text-destructive-text">
          {sent.error}
        </p>
      )}
      {sent?.sent && (
        <form action={action} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="business-email-code">Code from {sent.sent}</Label>
            <Input id="business-email-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} className="h-10 w-32 rounded-xl font-mono tracking-widest" required />
          </div>
          <Button type="submit" size="sm" disabled={checking}>
            {checking && <Loader2 className="animate-spin" aria-hidden />} Confirm
          </Button>
          {state?.error && (
            <p role="alert" className="basis-full text-xs text-destructive-text">
              {state.error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
