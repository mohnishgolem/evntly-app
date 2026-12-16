import { ArrowRight, BadgeCheck, Images, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WaitlistForm } from "@/components/founding/waitlist-form";
import { ListingPreview } from "@/components/vendor-journey/listing-preview";
import { VendorCta } from "@/components/vendor-journey/vendor-cta";
import { LAUNCH_CITY } from "@/lib/config";
import { landingCtaDetail } from "@/lib/vendor-landing-test";
import { SETUP_TIME } from "@/lib/vendor-terms";
import type { ListingDraft } from "@/lib/vendor-journey/draft";

// The short arm of the /become-a-vendor test (lib/vendor-landing-test.ts):
// one screen, one button into the builder. Same headline and claims as the
// long page; the details (costs, checks, questions) are one tap away.

const PARTS = [
  { icon: Store, label: "Your business" },
  { icon: Images, label: "Photos and a package" },
  { icon: BadgeCheck, label: "We check it, you go live" },
];

export function ShortLanding({
  start,
  example,
  liveLine,
  faq,
}: {
  start: string;
  example: ListingDraft;
  liveLine: React.ReactNode;
  faq: { q: string; a: string }[];
}) {
  return (
    <>
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-8 pb-10 sm:px-6 lg:grid-cols-[1fr_400px] lg:pt-16">
        <div>
          <h1 className="text-[36px] leading-[1.05] font-bold tracking-tight text-balance sm:text-[54px]">
            Your next client is planning an event in {LAUNCH_CITY}.
          </h1>
          <p className="mt-4 max-w-xl text-[18px] leading-relaxed text-muted-foreground">
            List your event business free. Takes {SETUP_TIME}, no account to start.
          </p>
          <Button
            size="lg"
            className="mt-7 h-13 w-full px-7 text-[17px] sm:w-auto"
            nativeButton={false}
            render={
              <VendorCta href={start} where={landingCtaDetail("short", "hero")}>
                Create my free listing <ArrowRight aria-hidden />
              </VendorCta>
            }
          />
          <ol className="mt-7 space-y-3" aria-label="How it works">
            {PARTS.map((p, i) => (
              <li key={p.label} className="flex items-center gap-3 text-[16px] font-medium">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-bold text-primary-text tabular-nums">{i + 1}</span>
                <p.icon className="size-5 text-primary" aria-hidden />
                {p.label}
              </li>
            ))}
          </ol>
          {liveLine}
          <p className="mt-6 text-[15px]">
            <VendorCta href="#help" where={landingCtaDetail("short", "help")} className="font-medium underline underline-offset-2">
              Rather we set it up with you?
            </VendorCta>
          </p>
        </div>
        <figure className="hidden lg:block">
          <ListingPreview draft={example} compact />
          <figcaption className="mt-2 text-center text-xs text-muted-foreground">Example of what you&apos;ll build. Not a real business.</figcaption>
        </figure>
      </section>

      <section id="help" aria-labelledby="help-heading" className="mx-auto max-w-3xl scroll-mt-24 px-4 py-10 sm:px-6">
        <div className="rounded-[28px] bg-secondary p-6 sm:p-8">
          <h2 id="help-heading" className="text-[24px] font-bold tracking-tight">
            Busy? We&apos;ll set it up with you.
          </h2>
          <p className="mt-2 text-[15px] text-muted-foreground">Free. You check and approve everything.</p>
          <div className="mt-5 rounded-card bg-background p-5">
            <WaitlistForm assisted submitLabel="Ask for free setup help" />
          </div>
        </div>
      </section>

      <section aria-labelledby="faq-heading" className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <h2 id="faq-heading" className="sr-only">
          Questions
        </h2>
        <div className="divide-y divide-border rounded-card border border-border bg-background">
          {faq.map((f) => (
            <details key={f.q} className="group p-5">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-[16px] font-semibold">
                {f.q}
                <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
