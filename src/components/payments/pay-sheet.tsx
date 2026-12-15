"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { CheckoutElementsProvider, PaymentElement, useCheckoutElements } from "@stripe/react-stripe-js/checkout";
import { CircleAlert, CircleCheck, Clock, Loader2, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { THEME_CHANGE_EVENT } from "@/components/theme-toggle";
import { confirmMilestonePayment, payMilestone, type PaymentConfirmation } from "@/lib/actions/payments";
import { formatAud } from "@/lib/payments/money";
import { currentSheetTheme, stripeAppearance, type SheetTheme } from "@/lib/payments/stripe-appearance";

// Stripe.js loads on the first payment, not on every page.
let stripePromise: Promise<Stripe | null> | null = null;
function getStripe() {
  stripePromise ??= loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "");
  return stripePromise;
}

export type PaySummary = { vendorName: string; service: string; eventDate: string };

// In-app payment: Evntly's own sheet (summary, Pay button, errors, success)
// around Stripe's Payment Element, themed to match. Card details are typed
// into Stripe's iframe, never our page. When Stripe confirms the payment the
// sheet asks the server to record it from Stripe's own records (the webhook
// does the same; whichever is first wins, once). Retrying after a decline,
// or closing and reopening the sheet, reuses the same Checkout Session, so a
// customer can never be charged twice for one milestone.

type Outcome = PaymentConfirmation["status"] | "confirming";

/** Asks the server to record the payment, retrying briefly while Stripe settles. */
async function confirmWithRetries(milestoneId: string): Promise<PaymentConfirmation["status"]> {
  for (const wait of [0, 1500, 3000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const { status } = await confirmMilestonePayment(milestoneId);
    if (status === "funded" || status === "processing" || status === "failed") return status;
  }
  return "unknown";
}
export function PaySheet({
  milestoneId,
  name,
  kind,
  amountCents,
  summary,
}: {
  milestoneId: string;
  name: string;
  kind: string;
  amountCents: number;
  summary: PaySummary;
}) {
  const router = useRouter();
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [discountCents, setDiscountCents] = useState(0);
  const [discountName, setDiscountName] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // The launch offer is reserved when the form opens, so the price to pay
  // is known only from then on.
  const amount = formatAud(amountCents - discountCents);

  function open() {
    setError(null);
    startTransition(async () => {
      const res = await payMilestone(milestoneId);
      if (res?.clientSecret) {
        setDiscountCents(res.discountCents ?? 0);
        setDiscountName(res.discountLabel);
        setClientSecret(res.clientSecret);
      } else setError(res?.error ?? "We couldn't open the payment form. Please try again.");
    });
  }

  /** Reopens the form at the new price; returns why the code wasn't applied, if it wasn't. */
  async function applyCode(code: string): Promise<string | null> {
    const res = await payMilestone(milestoneId, code);
    if (res?.clientSecret) {
      setDiscountCents(res.discountCents ?? 0);
      setDiscountName(res.discountLabel);
      setClientSecret(res.clientSecret);
      return res.codeError ?? null;
    }
    if (res?.codeError) return res.codeError;
    setClientSecret(null);
    setError(res?.error ?? "We couldn't open the payment form. Please try again.");
    return null;
  }

  function onPaid() {
    setOutcome("confirming");
    confirmWithRetries(milestoneId).then((status) => {
      setOutcome(status);
      router.refresh();
    });
  }

  function close() {
    setClientSecret(null);
    if (!outcome) return;
    setOutcome(null);
    router.refresh();
  }

  return (
    <>
      <Button size="sm" disabled={pending} onClick={open}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Lock aria-hidden />}
        Pay {formatAud(amountCents)}
      </Button>
      {error && (
        <p role="alert" className="w-full text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Dialog open={!!clientSecret} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[92dvh] gap-5 overflow-y-auto p-5 sm:max-w-md sm:p-6">
          {outcome ? (
            <PaidView outcome={outcome} amount={amount} name={name} vendorName={summary.vendorName} onDone={close} />
          ) : (
            <>
              <DialogHeader>
                <DialogTitle className="text-lg">{kind === "deposit" ? "Pay your deposit" : `Pay for ${name}`}</DialogTitle>
                <DialogDescription>Evntly holds your payment until it&apos;s released to the vendor.</DialogDescription>
              </DialogHeader>
              <BookingSummary
                summary={summary}
                name={name}
                amount={amount}
                priceCents={amountCents}
                discountCents={discountCents}
                discountName={discountName}
              />
              <DiscountCodeField onApply={applyCode} />
              {clientSecret && (
                <CheckoutElementsProvider
                  // A new price means a new checkout: remount Stripe's form for it.
                  key={clientSecret}
                  stripe={getStripe()}
                  options={{
                    clientSecret,
                    elementsOptions: {
                      appearance: stripeAppearance(currentSheetTheme()),
                      savedPaymentMethod: { enableSave: "auto", enableRedisplay: "auto" },
                    },
                  }}
                >
                  <PaymentForm amount={amount} onPaid={onPaid} />
                </CheckoutElementsProvider>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function BookingSummary({
  summary,
  name,
  amount,
  priceCents,
  discountCents,
  discountName,
}: {
  summary: PaySummary;
  name: string;
  amount: string;
  priceCents: number;
  discountCents: number;
  discountName?: string;
}) {
  const rows: [string, string][] = [
    ["Vendor", summary.vendorName],
    ["Service", summary.service],
    ["Event date", summary.eventDate],
    ["Payment", name],
    ...(discountCents > 0
      ? ([
          ["Vendor's price", formatAud(priceCents)],
          [discountName ?? "Evntly launch offer", `\u2212${formatAud(discountCents)}`],
        ] as [string, string][])
      : []),
    ["Booking fees", "None"],
  ];
  return (
    <dl className="rounded-2xl bg-muted px-4 py-3 text-sm ring-1 ring-border">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-1">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right font-medium">{value}</dd>
        </div>
      ))}
      <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-border pt-3">
        <dt className="font-semibold">Total</dt>
        <dd className="text-xl font-semibold tabular-nums">{amount}</dd>
      </div>
    </dl>
  );
}

// "Have a discount code?" opens a small field. Applying a code reopens the
// payment at the new price (the server checks the code; one discount per
// payment, the bigger one wins).
function DiscountCodeField({ onApply }: { onApply: (code: string) => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, startApply] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 self-start text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
      >
        Have a discount code?
      </button>
    );
  }

  function apply(e: React.FormEvent) {
    e.preventDefault();
    const typed = code.trim();
    if (!typed) return;
    setMessage(null);
    startApply(async () => {
      const problem = await onApply(typed);
      setMessage(problem ? { ok: false, text: problem } : { ok: true, text: "Code applied." });
    });
  }

  return (
    <form onSubmit={apply} className="flex flex-col gap-2">
      <label htmlFor="discount-code" className="text-sm font-medium">
        Discount code
      </label>
      <div className="flex gap-2">
        <input
          id="discount-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={40}
          className="min-h-11 flex-1 rounded-full bg-muted px-4 text-sm uppercase ring-1 ring-border placeholder:normal-case focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="Enter code"
          aria-describedby={message ? "discount-code-message" : undefined}
        />
        <Button type="submit" variant="outline" disabled={busy || !code.trim()} className="min-h-11">
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Apply
        </Button>
      </div>
      {message && (
        <p
          id="discount-code-message"
          role={message.ok ? "status" : "alert"}
          className={message.ok ? "flex items-center gap-1.5 text-sm text-muted-foreground" : "text-sm text-destructive-text"}
        >
          {message.ok && <CircleCheck className="size-4" aria-hidden />}
          {message.text}
        </p>
      )}
    </form>
  );
}

function PaymentForm({ amount, onPaid }: { amount: string; onPaid: () => void }) {
  const result = useCheckoutElements();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checkout = result.type === "success" ? result.checkout : null;

  // Follow Evntly's light/dark toggle while the sheet is open.
  useEffect(() => {
    if (!checkout) return;
    function onTheme(e: Event) {
      checkout?.changeAppearance(stripeAppearance((e as CustomEvent<SheetTheme>).detail));
    }
    window.addEventListener(THEME_CHANGE_EVENT, onTheme);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onTheme);
  }, [checkout]);

  if (result.type === "error") {
    return (
      <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive-text">
        The payment form didn&apos;t load. Close this and try again — you haven&apos;t been charged.
      </p>
    );
  }

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!checkout || busy) return;
    setBusy(true);
    setError(null);
    // Cards and wallets finish here (3-D Secure opens in a Stripe pop-up);
    // only a bank redirect would leave the page, and it comes back here.
    const res = await checkout.confirm({ redirect: "if_required", returnUrl: window.location.href.split("?")[0] });
    setBusy(false);
    if (res.type === "success") onPaid();
    else
      setError(
        res.error.code === "paymentFailed"
          ? `${res.error.message} You haven't been charged — try again or use another card.`
          : res.error.message
      );
  }

  return (
    <form onSubmit={pay} className="space-y-4">
      {!ready && <FormSkeleton />}
      <div className={ready ? undefined : "h-0 overflow-hidden"}>
        <PaymentElement options={{ layout: "tabs" }} onReady={() => setReady(true)} />
      </div>
      {error && (
        <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={!ready || busy}>
        {busy ? (
          <>
            <Loader2 className="animate-spin" aria-hidden /> Processing…
          </>
        ) : (
          <>
            <Lock aria-hidden /> Pay {amount}
          </>
        )}
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5 text-success-text" aria-hidden />
        Payments are secured by Stripe. Evntly never sees your card details.
      </p>
    </form>
  );
}

function FormSkeleton() {
  return (
    <div className="space-y-3" aria-label="Loading payment form">
      <Skeleton className="h-11 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="h-11 rounded-xl" />
        <Skeleton className="h-11 rounded-xl" />
      </div>
      <Skeleton className="h-11 w-full rounded-xl" />
    </div>
  );
}

const OUTCOME_COPY: Record<Outcome, { title: string; body: (a: string, n: string, v: string) => string }> = {
  confirming: { title: "Confirming your payment…", body: () => "Stripe has accepted your payment. We're recording it on your booking." },
  funded: {
    title: "Payment received",
    body: (a, n, v) => `${a} for \u201c${n}\u201d is held by Evntly and released to ${v} as agreed in your payment plan.`,
  },
  processing: {
    title: "Payment processing",
    body: (a, n) => `Your bank is still confirming ${a} for \u201c${n}\u201d. You don't need to pay again: we'll email you when it clears.`,
  },
  open: {
    title: "Payment submitted",
    body: () => "Stripe is finishing your payment. You don't need to pay again: your booking updates within a few minutes and we'll email you.",
  },
  unknown: {
    title: "Payment submitted",
    body: () => "Stripe accepted your payment and we're recording it. You don't need to pay again: your booking updates within a few minutes and we'll email you.",
  },
  failed: {
    title: "Payment didn't go through",
    body: () => "You haven't been charged. Close this and try again, or use another card.",
  },
};

function PaidView({
  outcome,
  amount,
  name,
  vendorName,
  onDone,
}: {
  outcome: Outcome;
  amount: string;
  name: string;
  vendorName: string;
  onDone: () => void;
}) {
  const copy = OUTCOME_COPY[outcome];
  const good = outcome === "funded";
  const busy = outcome === "confirming";
  return (
    <div className="flex flex-col items-center gap-3 py-4 text-center" aria-live="polite">
      <span
        className={`flex size-14 items-center justify-center rounded-full animate-in zoom-in-50 duration-300 ${
          outcome === "failed" ? "bg-destructive/10" : good ? "bg-success/15" : "bg-muted"
        }`}
      >
        {busy ? (
          <Loader2 className="size-7 animate-spin text-muted-foreground" aria-hidden />
        ) : outcome === "failed" ? (
          <CircleAlert className="size-8 text-destructive-text" aria-hidden />
        ) : good ? (
          <CircleCheck className="size-8 text-success-text" aria-hidden />
        ) : (
          <Clock className="size-7 text-muted-foreground" aria-hidden />
        )}
      </span>
      <DialogTitle className="text-lg">{copy.title}</DialogTitle>
      <DialogDescription className="max-w-xs">{copy.body(amount, name, vendorName)}</DialogDescription>
      <Button size="lg" className="mt-2 w-full" onClick={onDone} disabled={busy}>
        {outcome === "failed" ? "Close" : "Done"}
      </Button>
    </div>
  );
}
