"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleIcon } from "@/components/auth/social-icons";
import { requestEmailCode, signInWithOAuth, verifyEmailCode, type EmailCodeState } from "@/lib/actions/auth";
import { MARKETING_CONSENT_LABEL } from "@/lib/legal/versions";

// Passwordless sign-in for the listing journey: one email field, then the
// 6-digit code from the email. Works the same for a new vendor and for one
// who already has an account (password or Google), and inside Instagram's
// and Facebook's in-app browsers, where Google sign-in is blocked and an
// email link would open in a different browser. No password to invent.

export function EmailCodeSignIn({ next, inAppBrowser = false }: { next: string; inAppBrowser?: boolean }) {
  const [sent, requestAction, requesting] = useActionState(requestEmailCode, null as EmailCodeState);
  const [email, setEmail] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [changing, setChanging] = useState(false);

  if (sent?.codeSent && sent.email && !changing) {
    return (
      <CodeStep
        email={sent.email}
        next={sent.next ?? next}
        marketing={marketing}
        onChangeEmail={() => setChanging(true)}
      />
    );
  }

  return (
    <div className="space-y-5">
      {inAppBrowser ? null : (
        <>
          <form action={signInWithOAuth.bind(null, "google", "vendor", next)}>
            <Button type="submit" variant="outline" size="lg" className="w-full gap-2">
              <GoogleIcon /> Continue with Google
            </Button>
          </form>
          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-border" />
            <span className="text-xs text-muted-foreground">or with your email</span>
            <div className="h-px flex-1 bg-border" />
          </div>
        </>
      )}

      <form
        className="space-y-4"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          setChanging(false);
          const data = new FormData(e.currentTarget);
          startTransition(() => requestAction(data));
        }}
      >
        <input type="hidden" name="next" value={next} />
        <div className="space-y-1.5">
          <Label htmlFor="code-email">Your email</Label>
          <Input
            id="code-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            placeholder="you@yourbusiness.com.au"
            className="h-12 rounded-xl text-[17px]"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!sent?.fieldErrors?.email || undefined}
            aria-describedby="code-email-help"
          />
          <p id="code-email-help" className={sent?.fieldErrors?.email ? "text-sm text-destructive-text" : "text-xs text-muted-foreground"}>
            {sent?.fieldErrors?.email?.[0] ?? "We'll email you a 6-digit code. No password needed. Already have an account? Use the same email."}
          </p>
        </div>

        <div className="space-y-3">
          <label className="flex items-start gap-2 text-sm leading-snug text-muted-foreground">
            <Checkbox
              name="agreedToTerms"
              checked={agreed}
              onCheckedChange={(v) => setAgreed(v === true)}
              className="mt-0.5"
              aria-label="I agree to the Terms and Conditions"
            />
            <span>
              I agree to Evntly&apos;s{" "}
              <Link href="/terms" target="_blank" className="underline underline-offset-2 hover:text-foreground">
                Terms
              </Link>{" "}
              and{" "}
              <Link href="/privacy-policy" target="_blank" className="underline underline-offset-2 hover:text-foreground">
                Privacy Policy
              </Link>
              . I&apos;m 18 or older.
            </span>
          </label>
          {sent?.fieldErrors?.agreedToTerms && <p className="text-sm text-destructive-text">{sent.fieldErrors.agreedToTerms[0]}</p>}
          <label className="flex items-start gap-2 text-sm leading-snug text-muted-foreground">
            <Checkbox checked={marketing} onCheckedChange={(v) => setMarketing(v === true)} className="mt-0.5" aria-label="Marketing emails" />
            <span>{MARKETING_CONSENT_LABEL}</span>
          </label>
        </div>

        {sent?.error && (
          <p role="alert" className="text-sm text-destructive-text">
            {sent.error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={requesting || !agreed}>
          {requesting ? <Loader2 className="animate-spin" aria-hidden /> : null} Email me a code
        </Button>
      </form>
    </div>
  );
}

/**
 * Claim-first code screen: the address stays in an httpOnly cookie on the
 * server, so the page only names it ("the email you gave us in our chat").
 */
export function ClaimCodeStep({ next, given }: { next: string; given: boolean }) {
  return (
    <CodeStep
      email=""
      next={next}
      marketing={false}
      claim={{ label: given ? "the email you gave us in our chat" : "your email", given }}
      onChangeEmail={() => history.back()}
    />
  );
}

function CodeStep({
  email,
  next,
  marketing,
  onChangeEmail,
  claim,
}: {
  email: string;
  next: string;
  marketing: boolean;
  onChangeEmail: () => void;
  claim?: { label: string; given: boolean };
}) {
  const [state, verifyAction, verifying] = useActionState(verifyEmailCode, null as EmailCodeState);
  const [resendState, resendAction, resending] = useActionState(requestEmailCode, null as EmailCodeState);
  const [code, setCode] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const codeError = state?.fieldErrors?.code?.[0] ?? state?.fieldErrors?.email?.[0];
  const digits = code.replace(/\D/g, "");

  // Pasting or autofilling all six digits submits straight away.
  useEffect(() => {
    if (digits.length === 6 && !verifying && !codeError) formRef.current?.requestSubmit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-secondary px-4 py-4 text-[15px]">
        <p className="font-semibold">Check your email</p>
        <p className="mt-1 text-muted-foreground">
          We sent a 6-digit code to <span className="font-medium break-all text-foreground">{claim ? claim.label : email}</span>. Keep this
          page open and type it here{claim ? ": your listing saves as soon as it's right" : ""}.
        </p>
      </div>

      <form
        ref={formRef}
        className="space-y-3"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => verifyAction(data));
        }}
      >
        {claim ? <input type="hidden" name="fromClaim" value="1" /> : <input type="hidden" name="email" value={email} />}
        <input type="hidden" name="next" value={next} />
        {marketing && <input type="hidden" name="marketingOptIn" value="on" />}
        <Label htmlFor="email-code" className="sr-only">
          6-digit code
        </Label>
        <Input
          id="email-code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 \-]*"
          maxLength={12}
          autoFocus
          required
          placeholder="••••••"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-describedby="email-code-help"
          aria-invalid={!!codeError || undefined}
          className="h-14 rounded-xl text-center text-2xl tracking-[0.4em] tabular-nums"
        />
        <p id="email-code-help" role={codeError ? "alert" : undefined} className={codeError ? "text-sm text-destructive-text" : "text-xs text-muted-foreground"}>
          {codeError ??
            (claim
              ? "Type the code here to finish. The button in the email opens a new page, where you'd tick the agreement again and tap Save."
              : "Opened the email on another phone or computer? Tap the button in it instead: your listing comes with you.")}
        </p>
        {state?.error && (
          <p role="alert" className="text-sm text-destructive-text">
            {state.error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={verifying || digits.length < 6}>
          {verifying ? <Loader2 className="animate-spin" aria-hidden /> : null} Continue
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <form action={resendAction}>
          {claim ? <input type="hidden" name="fromClaim" value="1" /> : <input type="hidden" name="email" value={email} />}
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="resend" value="1" />
          {resendState?.resent ? (
            <span role="status">New code sent. Check your junk folder too.</span>
          ) : (
            <button type="submit" disabled={resending} className="font-medium text-foreground underline underline-offset-2">
              {resending ? "Sending…" : "Send a new code"}
            </button>
          )}
        </form>
        {claim?.given ? (
          <span>Not your inbox any more? Email hello@evntlyapp.com</span>
        ) : (
          <button type="button" onClick={onChangeEmail} className="font-medium text-foreground underline underline-offset-2">
            Use a different email
          </button>
        )}
      </div>
      {resendState?.error && <p className="text-sm text-destructive-text">{resendState.error}</p>}
    </div>
  );
}
