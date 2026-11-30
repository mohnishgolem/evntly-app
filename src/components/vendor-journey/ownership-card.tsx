import { BadgeCheck, ShieldAlert } from "lucide-react";
import { BusinessEmailForm } from "@/components/vendor-journey/business-email-form";
import { OwnershipCodeForm } from "@/components/vendor-journey/ownership-code-form";

// Shown on the finish page after someone claims a prepared listing without
// the email the owner gave us. We send a code INTO the business's own
// Instagram/Facebook thread or website email (the channel we contacted them
// through) and they type it here: proof they can read that channel. The code
// is never shown on this page. They can keep setting up meanwhile; the
// listing can't be approved until it's confirmed.
export function OwnershipCodeCard({
  verified,
  rejected,
  method,
  locked = false,
  businessEmail = null,
}: {
  verified: boolean;
  rejected: boolean;
  method: "email_match" | "email_review" | "channel_code" | null;
  locked?: boolean;
  /** Masked TRUSTED business email (database-checked), when that option is on. */
  businessEmail?: string | null;
}) {
  if (verified) {
    return (
      <p className="mb-6 flex gap-2.5 rounded-2xl bg-secondary p-4 text-sm">
        <BadgeCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        Business ownership confirmed. Thanks!
      </p>
    );
  }
  if (rejected) {
    return (
      <div role="alert" className="mb-6 rounded-2xl border-2 border-destructive/40 p-4 text-sm">
        <p className="font-semibold">We couldn&apos;t confirm you own this business</p>
        <p className="mt-1 text-muted-foreground">
          This listing stays private. If it is yours, email hello@evntlyapp.com from the address on your business website and we&apos;ll sort it out.
        </p>
      </div>
    );
  }
  if (method === "email_review") {
    return (
      <div className="mb-6 rounded-2xl bg-secondary p-4 text-sm">
        <p className="flex gap-2.5">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          We&apos;re checking your email belongs to the business (usually within a day). Keep setting up your listing meanwhile.
        </p>
        {businessEmail && !locked && <BusinessEmailForm masked={businessEmail} />}
      </div>
    );
  }
  if (method !== "channel_code") return null;
  return (
    <section aria-labelledby="ownership-heading" className="mb-6 rounded-2xl border-2 border-primary/40 p-4 sm:p-5">
      <div className="flex gap-2.5">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 id="ownership-heading" className="font-semibold">
            One quick check: confirm it&apos;s your business
          </h2>
          {locked ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Too many tries. We&apos;ll confirm it with you directly in the chat where we messaged you. Keep setting up your listing meanwhile.
            </p>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                We&apos;ll send a short code to your business&apos;s Instagram or Facebook (the chat where we messaged you), usually within a few hours. Type it
                here. Only enter it on evntlyapp.com, and never share it with anyone.
              </p>
              <OwnershipCodeForm />
              {businessEmail && <BusinessEmailForm masked={businessEmail} />}
            </>
          )}
          <p className="mt-3 text-xs text-muted-foreground">You can keep finishing and submit your listing now. Nobody else can claim it in the meantime.</p>
        </div>
      </div>
    </section>
  );
}
