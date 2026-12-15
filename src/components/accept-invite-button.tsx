"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { acceptBookingInvite } from "@/lib/actions/connections";

/** Joins the booking; on success the action redirects to it. */
export function AcceptInviteButton({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="grid gap-2">
      <Button
        size="lg"
        disabled={pending}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            const res = await acceptBookingInvite(token);
            if (res?.error) setError(res.error);
          });
        }}
      >
        {pending ? "Joining…" : "Join this booking"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
    </div>
  );
}
