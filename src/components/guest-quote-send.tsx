"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CustomerTermsText } from "@/components/auth/customer-terms";
import { MARKETING_CONSENT_LABEL } from "@/lib/legal/versions";
import { requestQuote, type QuoteRequestDraft } from "@/lib/actions/quotes";
import { startGuestQuote, verifyGuestQuoteCode, type GuestContact } from "@/lib/actions/guest-quote";
import { clearQuoteDraft, saveQuoteDraft } from "@/lib/quote-draft";
import { confirmGuestCode, QUOTE_CODE_LENGTH, sendGuestCode, type GuestFieldErrors, type GuestQuoteDeps } from "@/lib/guest-quote-flow";

// "Ask first, account after": a guest finishes the quote form here, in the
// sheet, with a first name, email and a 6-digit code. No password and no
// page change; the code makes (or signs in) their customer account, then the
// request goes to the vendor.

const deps: GuestQuoteDeps = {
  startGuestQuote,
  verifyGuestQuoteCode,
  requestQuote,
  saveDraft: saveQuoteDraft,
  clearDraft: clearQuoteDraft,
};

/** The review step's send area: the usual button signed in, the guest steps otherwise. */
export function QuoteSendActions({ guest, pending, onSend, guestSlot }: { guest: boolean; pending: boolean; onSend: () => void; guestSlot: ReactNode }) {
  if (guest) return <>{guestSlot}</>;
  return (
    <Button size="lg" disabled={pending} onClick={onSend}>
      {pending ? "Sending…" : "Send quote request"}
    </Button>
  );
}

/** One extra line on the "Request sent" screen when the code made their account. */
export function QuoteSentNote({ newAccount }: { newAccount: boolean }) {
  if (!newAccount) return null;
  return <p className="text-sm text-muted-foreground">We&apos;ve made you a free Evntly account with this email so you can see the vendor&apos;s reply.</p>;
}

export function GuestQuoteSend({
  vendorId,
  draft,
  eventId,
  bookPath,
  onSent,
  onSignedInError,
}: {
  vendorId: string;
  draft: QuoteRequestDraft;
  eventId?: string;
  /** The vendor page with the form open: where /login/mfa returns to. */
  bookPath: string;
  onSent: (newAccount: boolean) => void;
  /** Signed in, but the request didn't go: the form carries on as a signed-in one. */
  onSignedInError: (error: string) => void;
}) {
  const router = useRouter();
  const [contact, setContact] = useState<GuestContact & { marketingOptIn: boolean }>({ firstName: "", email: "", agreedToTerms: false, marketingOptIn: false });
  const [phase, setPhase] = useState<"contact" | "code">("contact");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<GuestFieldErrors>();
  const [code, setCode] = useState("");
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);

  async function run(task: () => Promise<void>) {
    // A fast double tap can land before the disabled state renders.
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await task();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function send() {
    void run(async () => {
      setError(undefined);
      setFieldErrors(undefined);
      const res = await sendGuestCode(deps, vendorId, draft, contact);
      if (res.ok) {
        setCode("");
        setResent(false);
        setPhase("code");
      } else {
        setError(res.error);
        setFieldErrors(res.fieldErrors);
      }
    });
  }

  // Through the same guard as sending and checking, so a new code can't be
  // asked for while one is being checked (or the other way round).
  function resend() {
    void run(async () => {
      setResending(true);
      setError(undefined);
      try {
        const res = await sendGuestCode(deps, vendorId, draft, contact);
        if (res.ok) setResent(true);
        else setError(res.error ?? res.fieldErrors?.email?.[0] ?? "We couldn't send a new code. Please try again.");
      } finally {
        setResending(false);
      }
    });
  }

  function verify() {
    void run(async () => {
      setError(undefined);
      const res = await confirmGuestCode(deps, { vendorId, draft, eventId, email: contact.email.trim(), code, contact });
      if (res.kind === "sent") onSent(res.newAccount);
      // The draft is saved; /login/mfa returns to ?book=1, which reopens it.
      else if (res.kind === "mfa") router.push(`/login/mfa?next=${encodeURIComponent(bookPath)}`);
      else if (res.kind === "send-error") onSignedInError(res.error);
      else setError(res.error);
    });
  }

  if (phase === "code") {
    return (
      <GuestCodeForm
        email={contact.email.trim()}
        code={code}
        onCodeChange={(v) => {
          setCode(v);
          setError(undefined);
        }}
        onSubmit={verify}
        onResend={resend}
        onChangeEmail={() => {
          setPhase("contact");
          setError(undefined);
        }}
        pending={pending}
        resending={resending}
        resent={resent}
        error={error}
      />
    );
  }

  return (
    <GuestContactForm
      value={contact}
      onChange={(patch) => setContact((c) => ({ ...c, ...patch }))}
      onSubmit={send}
      pending={pending}
      error={error}
      fieldErrors={fieldErrors}
    />
  );
}

export function GuestContactForm({
  value,
  onChange,
  onSubmit,
  pending,
  error,
  fieldErrors,
}: {
  value: GuestContact & { marketingOptIn: boolean };
  onChange: (patch: Partial<GuestContact & { marketingOptIn: boolean }>) => void;
  onSubmit: () => void;
  pending: boolean;
  error?: string;
  fieldErrors?: GuestFieldErrors;
}) {
  return (
    <form
      className="space-y-3"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <p className="text-sm text-muted-foreground">Where should the vendor&apos;s reply go?</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="qr-first-name">First name</Label>
          <Input
            id="qr-first-name"
            className="h-11 rounded-xl sm:h-10"
            autoComplete="given-name"
            maxLength={40}
            required
            value={value.firstName}
            aria-invalid={!!fieldErrors?.firstName || undefined}
            onChange={(e) => onChange({ firstName: e.target.value })}
          />
          {fieldErrors?.firstName && <p className="text-sm text-destructive-text">{fieldErrors.firstName[0]}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="qr-email">Email</Label>
          <Input
            id="qr-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            className="h-11 rounded-xl sm:h-10"
            required
            value={value.email}
            aria-invalid={!!fieldErrors?.email || undefined}
            onChange={(e) => onChange({ email: e.target.value })}
          />
          {fieldErrors?.email && <p className="text-sm text-destructive-text">{fieldErrors.email[0]}</p>}
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-start gap-2">
          <Checkbox
            id="qr-terms"
            aria-labelledby="qr-terms-label"
            aria-describedby="qr-privacy"
            checked={value.agreedToTerms}
            onCheckedChange={(v) => onChange({ agreedToTerms: v === true })}
          />
          <Label id="qr-terms-label" htmlFor="qr-terms" className="text-sm leading-snug font-normal text-muted-foreground">
            <CustomerTermsText />
          </Label>
        </div>
        {fieldErrors?.agreedToTerms && <p className="text-sm text-destructive-text">{fieldErrors.agreedToTerms[0]}</p>}
        <div className="flex items-start gap-2">
          <Checkbox
            id="qr-marketing"
            aria-labelledby="qr-marketing-label"
            checked={value.marketingOptIn}
            onCheckedChange={(v) => onChange({ marketingOptIn: v === true })}
          />
          <Label id="qr-marketing-label" htmlFor="qr-marketing" className="text-sm leading-snug font-normal text-muted-foreground">
            {MARKETING_CONSENT_LABEL}
          </Label>
        </div>
        <p id="qr-privacy" className="text-xs leading-relaxed text-muted-foreground">
          We&apos;ll use your details to run your free account and connect you with vendors, as explained in our{" "}
          <Link href="/privacy-policy" target="_blank" className="underline underline-offset-2 hover:text-foreground">
            Privacy Policy
          </Link>
          . Some providers we use process data overseas.
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={pending || !value.agreedToTerms}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}Send request
      </Button>
      <p className="text-center text-xs text-muted-foreground">We&apos;ll email you a code to confirm it&apos;s you. No password needed.</p>
    </form>
  );
}

export function GuestCodeForm({
  email,
  code,
  onCodeChange,
  onSubmit,
  onResend,
  onChangeEmail,
  pending,
  resending = false,
  resent = false,
  error,
}: {
  email: string;
  code: string;
  onCodeChange: (code: string) => void;
  onSubmit: () => void;
  onResend: () => void;
  onChangeEmail: () => void;
  pending: boolean;
  resending?: boolean;
  resent?: boolean;
  error?: string;
}) {
  const digits = code.replace(/\D/g, "");
  // Pasting or autofilling the whole code sends straight away.
  useEffect(() => {
    if (digits.length === QUOTE_CODE_LENGTH && !pending && !error) onSubmit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits]);

  return (
    <form
      className="space-y-3"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <p className="text-sm">
        {`We've emailed a ${QUOTE_CODE_LENGTH}-digit code to `}
        <span className="font-medium break-all">{email}</span>. Enter it to send your request.
      </p>
      <Label htmlFor="qr-code" className="sr-only">
        {`${QUOTE_CODE_LENGTH}-digit code`}
      </Label>
      <Input
        id="qr-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 \-]*"
        // Room for spaces or dashes pasted with the digits.
        maxLength={QUOTE_CODE_LENGTH * 2}
        autoFocus
        required
        placeholder={"•".repeat(QUOTE_CODE_LENGTH)}
        value={code}
        onChange={(e) => onCodeChange(e.target.value)}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? "qr-code-error" : undefined}
        className="h-14 rounded-xl text-center text-2xl tracking-[0.4em] tabular-nums"
      />
      {error && (
        <p id="qr-code-error" role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={pending || digits.length < QUOTE_CODE_LENGTH}>
        {pending && !resending ? <Loader2 className="animate-spin" aria-hidden /> : null}
        {pending && !resending ? "Sending…" : "Send request"}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        {resent ? (
          <span role="status">New code sent. Check your junk folder too.</span>
        ) : (
          // pending covers checking a code too: one request at a time.
          <button type="button" onClick={onResend} disabled={pending} className="font-medium text-foreground underline underline-offset-2">
            {resending ? "Sending…" : "Send a new code"}
          </button>
        )}
        <button type="button" onClick={onChangeEmail} disabled={pending} className="font-medium text-foreground underline underline-offset-2">
          Change email
        </button>
      </div>
    </form>
  );
}
