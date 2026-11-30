"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { submitOwnershipCode, type OwnershipCodeState } from "@/lib/actions/vendor-journey";

/** The claimant types the code we sent to their business's own channel. */
export function OwnershipCodeForm() {
  const [state, action, pending] = useActionState<OwnershipCodeState, FormData>(submitOwnershipCode, null);
  if (state?.ok) {
    return (
      <p role="status" className="mt-3 text-sm font-medium text-success-text">
        Confirmed. Thanks, it&apos;s your listing.
      </p>
    );
  }
  return (
    <form action={action} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="space-y-1.5">
        <Label htmlFor="ownership-code">Your code</Label>
        <Input
          id="ownership-code"
          name="code"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="one-time-code"
          placeholder="EV-A1B2C3"
          className="h-11 w-44 rounded-xl font-mono text-lg tracking-widest uppercase"
          required
        />
      </div>
      <Button type="submit" size="lg" disabled={pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />} Confirm
      </Button>
      {state?.error && (
        <p role="alert" className="text-sm text-destructive-text sm:basis-full">
          {state.error}
        </p>
      )}
    </form>
  );
}
