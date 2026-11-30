import { BadgeCheck, ShieldAlert } from "lucide-react";
import { displayCode } from "@/lib/vendor-journey/ownership";

// Shown on the finish page after someone claims a prepared listing without
// a matching verified email. They prove it's their business by sending the
// code from the business's own Instagram/Facebook or website email: the channel we
// contacted them through. A person checks it; until then the listing can be
// finished and submitted, but not approved.
export function OwnershipCodeCard({
  code,
  verified,
  rejected,
  method = "channel_code",
}: {
  code: string | null;
  verified: boolean;
  rejected: boolean;
  method?: "email_match" | "email_review" | "channel_code" | null;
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
      <p className="mb-6 flex gap-2.5 rounded-2xl bg-secondary p-4 text-sm">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        We&apos;re checking your email belongs to the business (usually within a day). Keep setting up your listing meanwhile; nothing else is needed from you.
      </p>
    );
  }
  if (!code) return null;
  return (
    <section aria-labelledby="ownership-heading" className="mb-6 rounded-2xl border-2 border-primary/40 p-4 sm:p-5">
      <div className="flex gap-2.5">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 id="ownership-heading" className="font-semibold">
            One quick check: confirm it&apos;s your business
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Reply with this code in the chat where we messaged you (Instagram or Facebook), from your business&apos;s account, or email it to
            hello@evntlyapp.com from the address on your website.
          </p>
          <p className="mt-3 inline-block rounded-xl bg-secondary px-4 py-2 font-mono text-xl font-bold tracking-widest select-all">{displayCode(code)}</p>
          <p className="mt-3 text-xs text-muted-foreground">
            You can keep finishing and submit your listing now. We confirm codes within a day, and nobody else can claim this listing in the meantime.
          </p>
        </div>
      </div>
    </section>
  );
}
