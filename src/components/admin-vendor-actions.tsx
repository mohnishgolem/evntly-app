"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { setFoundingVendor, setQuoteLinkPilot, setVendorStatus, type VendorStatus } from "@/lib/actions/admin";

export function AdminVendorActions({
  vendorId,
  currentStatus,
  founding = false,
  canApprove = true,
  quoteLinkPilot,
}: {
  vendorId: string;
  // Omitted for the pending-review queue (Approve/Reject). Passed for
  // already-decided listings so the right follow-up action shows instead —
  // previously there was no way to suspend an approved vendor at all.
  currentStatus?: Exclude<VendorStatus, "pending_review">;
  founding?: boolean;
  /** False while the listing lacks 3 photos and 1 package (the database refuses it anyway). */
  canApprove?: boolean;
  /** Set only while QUOTE_LINKS=pilot: whether this listing can send quote links. */
  quoteLinkPilot?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function act(status: VendorStatus) {
    startTransition(async () => {
      setError(null);
      const res = await setVendorStatus(vendorId, status);
      if (res?.error) setError(res.error);
      else router.refresh();
    });
  }

  function toggleFounding() {
    startTransition(async () => {
      setError(null);
      const res = await setFoundingVendor(vendorId, !founding);
      if (res?.error) setError(res.error);
      else router.refresh();
    });
  }

  function togglePilot() {
    startTransition(async () => {
      setError(null);
      const res = await setQuoteLinkPilot(vendorId, !quoteLinkPilot);
      if (res?.error) setError(res.error);
      else router.refresh();
    });
  }

  const errorLine = error && <p className="w-full text-xs text-destructive">{error}</p>;

  if (currentStatus) {
    const reactivate = currentStatus === "suspended" || currentStatus === "rejected";
    return (
      <div className="flex flex-wrap items-center gap-2">
        {reactivate ? (
          <Button size="lg" disabled={pending} onClick={() => act("approved")}>
            Reactivate
          </Button>
        ) : (
          <Button size="lg" variant="outline" disabled={pending} onClick={() => act("suspended")}>
            Suspend
          </Button>
        )}
        {/* Sends the listing back to the review queue (hidden from Explore
            until approved again). */}
        <Button size="lg" variant="ghost" disabled={pending} onClick={() => act("pending_review")}>
          Move to pending
        </Button>
        <Button
          size="lg"
          variant={founding ? "secondary" : "ghost"}
          disabled={pending}
          aria-pressed={founding}
          onClick={toggleFounding}
        >
          {founding ? "Remove founding" : "Mark founding"}
        </Button>
        {quoteLinkPilot !== undefined && (
          <Button
            size="lg"
            variant={quoteLinkPilot ? "secondary" : "ghost"}
            disabled={pending}
            aria-pressed={quoteLinkPilot}
            onClick={togglePilot}
          >
            {quoteLinkPilot ? "Remove from quote link pilot" : "Add to quote link pilot"}
          </Button>
        )}
        {errorLine}
      </div>
    );
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <Button size="lg" disabled={pending || !canApprove} onClick={() => act("approved")}>
        Approve
      </Button>
      <Button size="lg" variant="outline" disabled={pending} onClick={() => act("rejected")}>
        Reject
      </Button>
      {errorLine}
    </div>
  );
}
