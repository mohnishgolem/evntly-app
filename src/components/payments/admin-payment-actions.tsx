"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAud, parseDollarsToCents } from "@/lib/payments/money";
import type { PaymentMismatch } from "@/lib/payments/server";
import {
  adminReconcileWithStripe,
  adminRefundMilestone,
  adminReleaseDisputed,
  adminRetryPayout,
  adminSetLaunchOffer,
  adminSetPaymentsEnabled,
  adminSetVendorTopup,
} from "@/lib/actions/payments";

export function LaunchOfferSwitch({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function set(next: boolean) {
    setError(null);
    startTransition(async () => {
      const res = await adminSetLaunchOffer(next);
      if (res?.error) setError(res.error);
      router.refresh();
    });
  }
  return (
    <div className="space-y-2">
      <Button size="sm" variant={enabled ? "outline" : "default"} disabled={pending} onClick={() => set(!enabled)}>
        {enabled ? "Switch the launch offer off" : "Switch the launch offer on"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Records a launch-offer top-up sent to the vendor by bank (or got back after a refund). */
export function VendorTopupAction({ milestoneId, mode }: { milestoneId: string; mode: "paid" | "recovered" }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {mode === "paid" ? "Mark sent" : "Mark got back"}
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={mode === "paid" ? "Bank transfer reference" : "How it was returned"}
        aria-label="Note"
        className="h-8 w-56"
        maxLength={500}
      />
      <Button
        size="sm"
        disabled={pending || !note.trim()}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const res = await adminSetVendorTopup(milestoneId, mode, note);
            if (res?.error) setError(res.error);
            else {
              setOpen(false);
              router.refresh();
            }
          })
        }
      >
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      {error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function PaymentsSwitch({ enabled, canEnable, reason }: { enabled: boolean; canEnable: boolean; reason?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  function set(next: boolean) {
    setError(null);
    startTransition(async () => {
      const res = await adminSetPaymentsEnabled(next);
      if (res?.error) setError(res.error);
      setConfirming(false);
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      {enabled ? (
        <Button variant="outline" disabled={pending} onClick={() => set(false)}>
          Switch online payments off
        </Button>
      ) : confirming ? (
        <div className="space-y-2 rounded-xl bg-warning/10 p-3 text-sm">
          <p>
            Turning payments on lets customers pay through Evntly and switches the message filter to <b>block</b> payment
            talk. Make sure the Terms describe Evntly holding funds first.
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={pending} onClick={() => set(true)}>
              Yes, switch on
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button disabled={pending || !canEnable} onClick={() => setConfirming(true)}>
          Switch online payments on
        </Button>
      )}
      {!enabled && !canEnable && reason && <p className="text-sm text-muted-foreground">{reason}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function MilestoneAdminActions({
  milestoneId,
  disputed,
  payoutFailed,
  refundable,
  refundableCents,
}: {
  milestoneId: string;
  disputed: boolean;
  payoutFailed: boolean;
  refundable: boolean;
  /** What's left to refund; the refund form defaults to all of it. */
  refundableCents?: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const amountCents = amount.trim() ? parseDollarsToCents(amount) : undefined;
  const amountOk =
    amountCents === undefined || (amountCents !== null && (refundableCents === undefined || amountCents <= refundableCents));
  const [mode, setMode] = useState<null | "refund" | "release">(null);
  const [msg, setMsg] = useState<string | null>(null);

  function run(fn: () => Promise<{ error?: string; success?: boolean } | null>) {
    setMsg(null);
    startTransition(async () => {
      const res = await fn();
      setMsg(res?.error ?? "Done.");
      if (!res?.error) setMode(null);
      router.refresh();
    });
  }

  return (
    <div className="mt-2 space-y-2">
      {mode ? (
        <div className="flex flex-wrap items-center gap-2">
          {mode === "refund" && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Amount ($)
              <Input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={refundableCents !== undefined ? `All ${formatAud(refundableCents)}` : "All"}
                aria-invalid={!amountOk}
                className="w-32"
              />
            </label>
          )}
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (recorded in the audit history)"
            className="max-w-xs"
          />
          <Button
            size="sm"
            variant={mode === "refund" ? "destructive" : "default"}
            disabled={pending || reason.trim().length < 5 || (mode === "refund" && !amountOk)}
            onClick={() =>
              run(() =>
                mode === "refund"
                  ? adminRefundMilestone(milestoneId, reason, amountCents ?? undefined)
                  : adminReleaseDisputed(milestoneId, reason)
              )
            }
          >
            {mode === "refund"
              ? amountCents
                ? `Refund ${formatAud(amountCents)}`
                : refundableCents !== undefined
                  ? `Refund ${formatAud(refundableCents)}`
                  : "Refund customer"
              : "Release to vendor"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {payoutFailed && (
            <Button size="sm" disabled={pending} onClick={() => run(() => adminRetryPayout(milestoneId))}>
              Retry payout
            </Button>
          )}
          {disputed && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setMode("release")}>
              Resolve: release
            </Button>
          )}
          {refundable && (
            <Button size="sm" variant="outline" className="text-destructive" disabled={pending} onClick={() => setMode("refund")}>
              Refund
            </Button>
          )}
        </div>
      )}
      {mode === "refund" && !amountOk && (
        <p className="text-xs text-destructive">
          Enter an amount up to {refundableCents !== undefined ? formatAud(refundableCents) : "what's left"}.
        </p>
      )}
      {mode === "refund" && (
        <p className="text-xs text-muted-foreground">
          If the vendor has been paid, their share of the refund is taken back from their Stripe balance first; Evntly gives back
          its commission on the refunded part.
        </p>
      )}
      {msg && (
        <p role="status" className="text-xs text-muted-foreground">
          {msg}
        </p>
      )}
    </div>
  );
}

/** Runs the read-only Stripe comparison on demand and lists what doesn't match. */
export function ReconcilePanel() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ checked: number; mismatches: PaymentMismatch[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function run() {
    setError(null);
    startTransition(async () => {
      const res = await adminReconcileWithStripe();
      if (res.error) setError(res.error);
      else setResult({ checked: res.checked ?? 0, mismatches: res.mismatches ?? [] });
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" disabled={pending} onClick={run}>
          {pending ? "Checking with Stripe…" : "Check against Stripe"}
        </Button>
        <span className="text-xs text-muted-foreground">Read-only. Compares the last 100 paid payments with Stripe.</span>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {result && (
        <div role="status">
          {result.mismatches.length === 0 ? (
            <p className="text-sm text-success-text">All {result.checked} payments match Stripe.</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border">
              <p className="px-4 py-2 text-sm font-medium">
                {result.mismatches.length} mismatch{result.mismatches.length === 1 ? "" : "es"} in {result.checked} payments
              </p>
              <table className="w-full text-sm">
                <thead className="bg-secondary text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Payment</th>
                    <th className="px-4 py-2 font-medium">Issue</th>
                    <th className="px-4 py-2 font-medium">Evntly</th>
                    <th className="px-4 py-2 font-medium">Stripe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {result.mismatches.map((x, i) => (
                    <tr key={`${x.milestoneId}-${i}`}>
                      <td className="px-4 py-2">
                        {x.bookingId ? (
                          <a href={`/bookings/${x.bookingId}`} className="hover:underline">
                            {x.name}
                          </a>
                        ) : (
                          x.name
                        )}
                      </td>
                      <td className="px-4 py-2">{x.issue}</td>
                      <td className="px-4 py-2 tabular-nums text-muted-foreground">{x.evntly}</td>
                      <td className="px-4 py-2 tabular-nums text-muted-foreground">{x.stripe}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
