import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Clock, PartyPopper, ShieldCheck } from "lucide-react";
import { AbnCard } from "@/components/vendor-journey/abn-card";
import { requireVendor } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { PortfolioUploader } from "@/components/portfolio-uploader";
import { PackageList, type VendorPackageRow } from "@/components/vendor-pricing";
import { CompletionChecklist, DescriptionCard, SetupRequestForm, SubmitForReviewButton } from "@/components/listing-completion";
import { plainDescription } from "@/lib/vendor-journey/plain-description";
import { Button } from "@/components/ui/button";
import { OwnershipCodeCard } from "@/components/vendor-journey/ownership-card";
import { claimOwnershipForProvider, preparedDraftForProvider, trustedBusinessEmailFor } from "@/lib/vendor-journey/server";
import { PORTFOLIO_COLUMNS } from "@/lib/public-columns";
import { FINISH_PATH, completionSteps, descriptionMinFor, isListingComplete, isServiceLed, minPhotosFor, quoteProfileComplete, recommendedPhotosFor, quoteProfileEnabled } from "@/lib/listing-completion";
import { QuoteProfileForm, type QuoteProfileValues } from "@/components/quote-profile-form";
import { moreServiceIdeas, quoteSuggestions } from "@/lib/quote-suggestions";

export const metadata: Metadata = {
  title: "Finish your listing",
  robots: { index: false, follow: false },
};

// One page to finish a listing: the checklist, photos, packages and the
// Submit button (R1). Everything saves as the vendor goes, so they can leave
// and come back here. Approved listings that are still missing photos or a
// package use it too (without the submit step).
export default async function FinishListingPage() {
  const session = await requireVendor(FINISH_PATH);
  const supabase = await createClient();

  const { data: listing, error: listingError } = await supabase
    .rpc("my_service_providers")
    .select("id, name, status, service_type, hourly_rate, pricing_model, base_price, created_at, abn, bio, event_types, city")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (listingError) throw new Error(`Couldn't load your listing: ${listingError.message}`);
  if (!listing) return null; // requireVendor already sent vendors without a listing away.

  const [{ data: items }, { data: packages }, { data: setupRequest }, claim] = await Promise.all([
    supabase
      .from("portfolio_items")
      .select(PORTFOLIO_COLUMNS)
      .eq("provider_id", listing.id)
      .order("sort_order", { ascending: true, nullsFirst: false }),
    supabase
      .from("vendor_packages")
      .select("id, provider_id, name, description, price_cents, included_hours, extra_hour_cents, inclusions, delivery_days, deposit_percent, active, sort_order")
      .eq("provider_id", listing.id)
      .order("sort_order")
      .order("price_cents"),
    supabase
      .from("listing_setup_requests")
      .select("id, status")
      .eq("provider_id", listing.id)
      .in("status", ["open", "ready"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Only this vendor's own listing id (from my_service_providers) is looked up.
    claimOwnershipForProvider(listing.id),
  ]);
  // What our team prepared (ABN candidate, packages without prices), same own-listing id.
  const prepared = await preparedDraftForProvider(listing.id);

  // Only while ownership is pending, and only when the database trusts the address.
  const businessEmail =
    claim && !claim.ownership_verified_at && !claim.ownership_rejected_at ? await trustedBusinessEmailFor(claim.id) : null;

  // Quote-priced vendors may describe how they quote instead of adding a
  // priced package (20261206090000, behind LISTING_QUOTE_PROFILE).
  const quoteOption = quoteProfileEnabled() && listing.pricing_model === "quote";
  const saved = quoteOption ? await loadQuoteProfile(supabase, listing.id) : null;
  // Nothing saved yet: pre-fill suggestions for the vendor to confirm or edit.
  const quote =
    saved && saved.services.length === 0 && !saved.needs
      ? (() => {
          const s = quoteSuggestions(listing.service_type as string | null, {
            eventTypes: (listing.event_types as string[] | null) ?? [],
            bio: listing.bio as string | null,
          });
          return { ...saved, services: s.services, needs: s.needs, replyHours: s.replyHours, suggested: true };
        })()
      : saved;
  // Only what the vendor SAVED counts (suggestions don't complete anything).
  const quoteDone = quoteOption && quoteProfileComplete(saved && { services: saved.services, needs: saved.needs, replyHours: saved.replyHours });

  const counts = {
    photos: (items ?? []).length,
    packages: ((packages ?? []) as VendorPackageRow[]).filter((p) => p.active).length,
  };
  const category = listing.service_type as string | null;
  const description = listing.bio as string | null;
  const minPhotos = minPhotosFor(category);
  const recommendedPhotos = recommendedPhotosFor(category);
  const complete = isListingComplete({ ...counts, quoteProfile: quoteDone, category, description });
  const hasAbn = !!listing.abn;
  const steps = completionSteps({ ...counts, status: listing.status, hasAbn, abnPrepared: !!prepared?.abnCandidate, quoteOption, quoteProfile: quoteDone, category, description });
  const isDraft = listing.status === "draft";
  // Just saved (the claim's last screen lands here): say so plainly, then
  // show what's left. Assumes the server clock; only affects this banner.
  // eslint-disable-next-line react-hooks/purity
  const justSaved = isDraft && Date.now() - new Date(listing.created_at as string).getTime() < 15 * 60 * 1000;
  const left = steps.filter((st) => !st.done && st.key !== "submit").length;
  const descriptionStep = steps.find((x) => x.key === "description");

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      {justSaved && (
        <div role="status" className="mb-6 flex gap-3 rounded-2xl bg-success/10 p-4 ring-1 ring-success/30">
          <PartyPopper className="mt-0.5 size-5 shrink-0 text-success-text" aria-hidden />
          <div>
            <p className="font-semibold">{listing.name} is saved</p>
            <p className="mt-0.5 text-sm text-foreground/80">
              It&apos;s private until you submit it and we approve it. {left > 0 ? `${left} thing${left === 1 ? "" : "s"} left on the checklist below.` : "Everything's done: submit it below."}
            </p>
            {claim?.ownership_method === "channel_code" && !claim.ownership_verified_at && (
              <p className="mt-1.5 text-sm text-foreground/80">
                One more thing from us: we&apos;ll send a short code to your business&apos;s Instagram or Facebook chat, usually within a few hours. You don&apos;t
                need to wait for it: finish your listing and submit it now.
              </p>
            )}
          </div>
        </div>
      )}
      <h1 className="mb-1 text-2xl font-bold">{isDraft ? "Finish your listing" : "Your listing"}</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        {isDraft
          ? `${listing.name} is saved. ${hasAbn ? "Add " : prepared?.abnCandidate ? "Confirm your ABN, then add " : "Add your ABN, "}${isServiceLed(category) ? "a photo of you at work" : "a photo of your work"}${isServiceLed(category) ? ", a description of how you run the day" : ", a short description of your work"} and ${quoteOption ? "your quote details (or a package)" : "a package"}, then submit it for review. You can leave and come back any time.`
          : `${listing.name}: photos and packages are what customers look at first.`}
      </p>

      {(claim?.ownership_method === "channel_code" || claim?.ownership_method === "email_review") && (
        <OwnershipCodeCard
          method={claim.ownership_method}
          verified={!!claim.ownership_verified_at}
          rejected={!!claim.ownership_rejected_at}
          locked={claim.ownership_attempts >= 5}
          codeSentAt={claim.ownership_code_sent_at}
          businessEmail={businessEmail}
        />
      )}

      {listing.status === "pending_review" && (
        <p className="mb-6 flex gap-2.5 rounded-2xl surface-raised p-4 text-sm">
          <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          Submitted. Our team is reviewing your listing and we&apos;ll email you when it&apos;s live.
        </p>
      )}
      {listing.status === "approved" && (
        <p className="mb-6 flex gap-2.5 rounded-2xl surface-raised p-4 text-sm">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          {complete
            ? "Your listing is live and complete."
            : "Your listing is live, but customers skip listings without photos and packages. Add them below."}
        </p>
      )}
      {setupRequest?.status === "ready" && isDraft && (
        <p className="mb-6 rounded-2xl border border-primary/40 bg-primary/5 p-4 text-sm">
          We&apos;ve prepared your photos and packages. Check them below, change anything you like, then submit.
        </p>
      )}

      {/* Done-with-you, offered before the uploader rather than only below the
          Submit button, where few vendors saw it. */}
      {/* One offer, collapsed: opens in place (it used to appear here AND
          again below the Submit button). */}
      {!complete && isDraft && setupRequest?.status !== "open" && setupRequest?.status !== "ready" && (
        <details id="done-for-you" className="mb-6 scroll-mt-24 rounded-2xl surface-raised p-4 text-sm">
          <summary className="cursor-pointer font-medium">Short on time? We can add your photos and package for you</summary>
          <div className="mt-3">
            <SetupRequestForm providerId={listing.id} startOpen />
          </div>
        </details>
      )}

      <div className="space-y-6">
        <CompletionChecklist steps={isDraft ? steps : steps.filter((s) => s.key !== "submit")} />

        {!hasAbn && <AbnCard providerId={listing.id} candidate={prepared?.abnCandidate ?? null} />}

        {isDraft && descriptionStep && !descriptionStep.done && (
          <section id="description" aria-labelledby="description-heading" className="space-y-3">
            <h2 id="description-heading" className="text-lg font-semibold">
              {isServiceLed(category) ? "How you run the day" : "About your work"}
            </h2>
            <DescriptionCard
              providerId={listing.id}
              initial={description ?? ""}
              prepared={plainDescription({
                serviceType: category ?? "",
                businessName: listing.name as string,
                city: (listing.city as string | null) ?? "",
                eventTypes: (listing.event_types as string[] | null) ?? [],
                notes: "",
              })}
              min={descriptionMinFor(category)}
              serviceLed={isServiceLed(category)}
            />
          </section>
        )}

        <section id="photos" aria-labelledby="photos-heading" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="photos-heading" className="text-lg font-semibold">
              {isServiceLed(category) ? "A photo of you at work" : "Photos of your work"}
            </h2>
            <p
              className={`flex items-center gap-1.5 text-sm font-medium ${counts.photos >= minPhotos ? "text-success-text" : "text-muted-foreground"}`}
              aria-live="polite"
            >
              {counts.photos >= minPhotos && <CheckCircle2 className="size-4" aria-hidden />}
              {counts.photos >= minPhotos ? `${counts.photos} added` : "1 needed to submit"}
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            {counts.photos < minPhotos
              ? `One good photo is enough to submit. We recommend ${recommendedPhotos} or more: you can pick several at once, and add more any time, even after you're live.`
              : counts.photos < recommendedPhotos
                ? `You can submit now. Listings with ${recommendedPhotos} or more photos get more enquiries, so add more whenever you can.`
                : "Great portfolio. You can add or remove photos any time."}
          </p>
          <PortfolioUploader providerId={listing.id} userId={session.user.id} items={items ?? []} />
        </section>

        {quoteOption && quote && (
          <section id="quote" aria-labelledby="quote-heading" className="space-y-3">
            <h2 id="quote-heading" className="text-lg font-semibold">
              How you quote
            </h2>
            <p className="text-sm text-muted-foreground">
              You price by quote, so you don&apos;t need a fixed package. Tell customers what you offer and what you need to know, and you&apos;re done.
            </p>
            <QuoteProfileForm
              providerId={listing.id}
              initial={quote}
              ideas={moreServiceIdeas(listing.service_type as string | null, quote.services)}
            />
          </section>
        )}

        <section id="packages" aria-labelledby="packages-heading" className="space-y-3">
          <h2 id="packages-heading" className="text-lg font-semibold">
            Packages{quoteOption ? " (optional)" : ""}
          </h2>
          <PackageList
            listingId={listing.id}
            listing={listing}
            packages={(packages ?? []) as VendorPackageRow[]}
            category={listing.service_type as string | null}
            prepared={prepared?.preparedPackages ?? []}
          />
        </section>

        {isDraft && (
          <>
            <SubmitForReviewButton
              providerId={listing.id}
              ready={complete}
              needsAbn={!hasAbn}
              todo={steps.filter((x) => !x.done && x.key !== "submit").map((x) => x.label.charAt(0).toLowerCase() + x.label.slice(1))}
            />
            {setupRequest?.status === "open" ? (
              <p className="rounded-2xl surface-raised p-4 text-sm">
                We have your &quot;set it up for me&quot; request and will email you when your listing is ready to
                check.
              </p>
            ) : null}
          </>
        )}

        {!isDraft && !complete && <SendUsYourPhotos listingName={listing.name} />}

        {!isDraft && (
          <Button variant="outline" nativeButton={false} render={<Link href="/vendor-dashboard/business">Back to your listing</Link>} />
        )}
      </div>
    </div>
  );
}

// Live listings can't use "Set it up for me" (that flow prepares a draft for
// the vendor to check before review). Approved vendors who haven't added
// photos get the same done-with-you route by email or DM instead: they send
// photos and a price, we add them with their written OK.
function SendUsYourPhotos({ listingName }: { listingName: string }) {
  const subject = encodeURIComponent(`Photos and packages for ${listingName}`);
  const body = encodeURIComponent(
    "Hi Evntly team,\n\nPlease add these to my listing. I'm happy for you to use the attached photos on my Evntly listing.\n\nMy usual package and price:\n\n"
  );
  return (
    <section id="done-for-you" aria-labelledby="send-photos-heading" className="scroll-mt-24 rounded-2xl border border-border p-5">
      <h2 id="send-photos-heading" className="text-[17px] font-semibold">
        Rather we add them for you?
      </h2>
      <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">
        Send us 3 photos of your work and your usual package with its price. We&apos;ll add them to your listing,
        usually within one business day.
      </p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button nativeButton={false} render={<a href={`mailto:hello@evntlyapp.com?subject=${subject}&body=${body}`}>Email your photos</a>} />
        <Button variant="outline" nativeButton={false} render={<a href="https://www.instagram.com/evntly.au/">Message @evntly.au</a>} />
      </div>
    </section>
  );
}

async function loadQuoteProfile(supabase: Awaited<ReturnType<typeof createClient>>, providerId: string): Promise<QuoteProfileValues> {
  const { data } = await (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>)("my_quote_profile", {
    p_provider_id: providerId,
  });
  const r = (
    data as
      | {
          services: string[] | null;
          needs: string | null;
          reply_hours: number | null;
          range_min: number | null;
          range_max: number | null;
          display: string | null;
          price_from: number | null;
          range_public: boolean | null;
        }[]
      | null
  )?.[0];
  const display = (["quote", "from", "range", "packages"] as const).find((d) => d === r?.display) ?? "quote";
  return {
    services: r?.services ?? [],
    needs: r?.needs ?? "",
    replyHours: r?.reply_hours ?? null,
    rangeMin: r?.range_min ?? null,
    rangeMax: r?.range_max ?? null,
    display,
    priceFrom: r?.price_from ?? null,
    rangePublic: r?.range_public === true,
  };
}
