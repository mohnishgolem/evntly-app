import Link from "next/link";

/**
 * The words of the customer Terms checkbox: the sign-up form and the guest
 * quote form share them, so a customer agrees to the same documents (and
 * record_signup_consents records the same ones) whichever way they join.
 */
export function CustomerTermsText() {
  return (
    <span>
      I agree to Evntly&apos;s{" "}
      <Link href="/terms" target="_blank" className="underline underline-offset-2 hover:text-foreground">
        Terms &amp; Conditions
      </Link>{" "}
      and{" "}
      <Link href="/cancellation-refund-dispute-policy" target="_blank" className="underline underline-offset-2 hover:text-foreground">
        Cancellation, Refund &amp; Dispute Policy
      </Link>
      . I&apos;m 18 or older.
    </span>
  );
}
