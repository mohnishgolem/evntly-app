"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MARKETING_CONSENT_LABEL } from "@/lib/legal/versions";
import { declineClaim, requestNewClaimLink, startClaim, type DeclineState, type NewLinkState, type StartClaimState } from "@/lib/actions/claim-flow";

/**
 * Claim-first: one consent tick and an emailed code, on the claim page.
 * With an email the owner gave us, there's nothing to type and the page
 * never shows the address.
 */
export function ClaimForm({ token, emailGiven, signedIn = false }: { token: string; emailGiven: boolean; signedIn?: boolean }) {
  const [state, action, pending] = useActionState<StartClaimState, FormData>(startClaim.bind(null, token), null);
  const [agree, setAgree] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const agreeError = state?.fieldErrors?.agree?.[0];
  const emailError = state?.fieldErrors?.email?.[0];
  return (
    <form action={action} className="mt-8 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div>
        <h2 className="text-lg font-semibold">Claim your profile</h2>
        <p className="mt-1 text-[15px] text-muted-foreground">
          {signedIn
            ? "You're already signed in. Tick the box and your profile is saved to your account."
            : emailGiven
              ? "We'll email a 6-digit code to the address you gave us in our chat. Type it in and your profile is saved."
              : "Enter your business email. We'll send a 6-digit code: type it in and your profile is saved."}
        </p>
      </div>
      {!emailGiven && !signedIn && (
        <div className="space-y-1.5">
          <Label htmlFor="claim-email">Business email</Label>
          <Input
            id="claim-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            placeholder="you@yourbusiness.com.au"
            className="h-12 rounded-xl text-base"
            aria-invalid={!!emailError || undefined}
            aria-describedby={emailError ? "claim-email-error" : undefined}
          />
          {emailError && (
            <p id="claim-email-error" role="alert" className="text-sm text-destructive-text">
              {emailError}
            </p>
          )}
        </div>
      )}
      <label className="flex items-start gap-3 text-[15px] leading-snug">
        <Checkbox checked={agree} onCheckedChange={(v) => setAgree(v === true)} className="mt-0.5" aria-describedby={agreeError ? "claim-agree-error" : undefined} />
        {agree && <input type="hidden" name="agree" value="on" />}
        {/* The two existing consent sentences, word for word, under one tick (Sai, 1 Dec 2026). */}
        <span>
          I agree to Evntly&apos;s{" "}
          <Link href="/terms" target="_blank" className="underline underline-offset-2">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy-policy" target="_blank" className="underline underline-offset-2">
            Privacy Policy
          </Link>
          . I&apos;m 18 or older. I agree to the{" "}
          <Link href="/vendor-agreement" target="_blank" className="underline underline-offset-2">
            Vendor Service Agreement
          </Link>{" "}
          and its{" "}
          <Link href="/vendor-agreement#schedule-1" target="_blank" className="underline underline-offset-2">
            fee schedule
          </Link>
          , and I&apos;m authorised to agree on behalf of this business.
        </span>
      </label>
      {agreeError && (
        <p id="claim-agree-error" role="alert" className="text-sm text-destructive-text">
          {agreeError}
        </p>
      )}
      <label className="flex items-start gap-3 text-sm text-muted-foreground">
        <Checkbox checked={marketing} onCheckedChange={(v) => setMarketing(v === true)} className="mt-0.5" aria-label="Marketing emails" />
        {marketing && <input type="hidden" name="marketingOptIn" value="on" />}
        <span>{MARKETING_CONSENT_LABEL}</span>
      </label>
      {state?.error && (
        <p role="alert" className="text-sm text-destructive-text">
          {state.error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={pending || !agree}>
        {pending ? (
          <>
            <Loader2 className="animate-spin" aria-hidden /> {signedIn ? "Saving your profile…" : "Sending your code…"}
          </>
        ) : (
          "Claim my profile"
        )}
      </Button>
      <p className="text-xs text-muted-foreground">We&apos;ll never ask for payment or bank details here.</p>
    </form>
  );
}

const OPTIONS = [
  { reason: "not_mine", label: "Not my business" },
  { reason: "not_interested", label: "Not interested" },
  { reason: "wrong_details", label: "Something's wrong in it" },
  { reason: "wrong_email", label: "I use a different email" },
] as const;

/** In-page "no thanks" (a mailto: link often does nothing in Instagram or Facebook). */
export function DeclinePanel({ token, draftFirst = false }: { token: string; draftFirst?: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<DeclineState, FormData>(declineClaim.bind(null, token), null);
  if (state?.done === "removed") {
    return (
      <p role="status" className="mt-4 rounded-xl bg-secondary p-3 text-sm">
        Done. We&apos;ve deleted this draft and we won&apos;t contact you again. Sorry for the bother.
      </p>
    );
  }
  // A draft-first invite has no owner email, so "different email" doesn't apply.
  const options = draftFirst ? OPTIONS.filter((o) => o.reason !== "wrong_email") : OPTIONS;
  if (state?.done === "declined") {
    return (
      <p role="status" className="mt-4 rounded-xl bg-secondary p-3 text-sm">
        Thanks, we&apos;ve passed this to our team. They&apos;ll remove this draft and stop contacting you about it within 2 business days.
      </p>
    );
  }
  if (state?.done === "email") {
    return (
      <p role="status" className="mt-4 rounded-xl bg-secondary p-3 text-sm">
        Thanks! We&apos;ll ask you in our chat which email you use and send you a new link for it, usually the same day. For your security we
        never change it from this page.
      </p>
    );
  }
  if (state?.done === "reported") {
    return (
      <p role="status" className="mt-4 rounded-xl bg-secondary p-3 text-sm">
        Thanks: we&apos;ll fix it and message you. Your link still works. You can also tap &quot;Change something first&quot; and fix it yourself.
      </p>
    );
  }
  return (
    <div className="mt-4 text-sm">
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="text-muted-foreground underline underline-offset-2">
          {draftFirst ? "Not for you? Delete this draft" : <>Not your business, wrong email, or something&apos;s wrong?</>}
        </button>
      ) : (
        <form action={action} className="flex flex-wrap gap-2">
          {options.map((o) => (
            <Button key={o.reason} type="submit" name="reason" value={o.reason} variant="raised" size="sm" disabled={pending}>
              {o.label}
            </Button>
          ))}
        </form>
      )}
      {state?.error && <p className="mt-2 text-destructive-text">{state.error}</p>}
    </div>
  );
}

/** Expired invitation: one tap asks our team for a new link. */
export function NewLinkRequest({ token }: { token: string }) {
  const [state, action, pending] = useActionState<NewLinkState, FormData>(requestNewClaimLink.bind(null, token), null);
  if (state?.done) {
    return (
      <p role="status" className="mt-6 rounded-xl bg-secondary p-3 text-sm">
        Thanks! We&apos;ll send you a new link in the chat where we messaged you, usually the same day.
      </p>
    );
  }
  return (
    <form action={action} className="mt-6">
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Sending…" : "Ask for a new link"}
      </Button>
      {state?.error && <p className="mt-2 text-sm text-destructive-text">{state.error}</p>}
    </form>
  );
}
