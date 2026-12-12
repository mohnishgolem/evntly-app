import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getPackagePrices, searchVendors } from "@/lib/data/vendors";
import { buildPriceGuide, priceGuideHeading, priceGuidePath } from "@/lib/price-guide";
import { getCurrentUser } from "@/lib/data/user";
import { LAUNCH_CITY, type VendorCategory } from "@/lib/config";
import { ExploreResults } from "@/components/explore-results";
import { serializeJsonLd } from "@/lib/json-ld";
import {
  breadcrumbJsonLd,
  categoryDescription,
  categoryFaqs,
  categoryFromSlug,
  categoryHeading,
  categoryIntro,
  categoryPages,
  categoryPath,
  categoryTips,
  listingLocalities,
  pageMetadata,
  realListings,
  vendorItemListJsonLd,
} from "@/lib/seo";

// One landing page per live category (/sydney/photographers, /sydney/djs…):
// a stable, crawlable URL with its own heading and copy, where Explore's
// ?category= filter is a query string search engines treat as a variant.
// Unknown slugs (and hidden categories such as venues) 404.
export const dynamicParams = false;

// generateMetadata and the page both need the list: one query per request.
const vendorsIn = cache((category: VendorCategory) => searchVendors({ category }));

export function generateStaticParams() {
  return categoryPages().map((p) => ({ category: p.slug }));
}

export async function generateMetadata({ params }: PageProps<"/sydney/[category]">): Promise<Metadata> {
  const category = categoryFromSlug((await params).category);
  if (!category) return {};
  const title = categoryPages().find((p) => p.category === category)?.title ?? categoryHeading(category);
  const real = realListings(await vendorsIn(category));
  return {
    ...pageMetadata({
      title: `${title} in ${LAUNCH_CITY}`,
      description: categoryDescription(category),
      path: categoryPath(category),
    }),
    // A page with no real listings yet (sample listings don't count) is thin
    // content: keep it out of the index until a vendor here is approved.
    ...(real.length === 0 ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function CategoryLandingPage({ params }: PageProps<"/sydney/[category]">) {
  const { category: slug } = await params;
  // Everything rendered comes from the fixed list of category pages, never
  // from the URL itself.
  const page = categoryPages().find((p) => p.slug === slug);
  if (!page) notFound();

  const { category, heading, title, path } = page;
  const [vendors, session] = await Promise.all([vendorsIn(category), getCurrentUser()]);
  const others = categoryPages().filter((p) => p.category !== category);
  const breadcrumbs = breadcrumbJsonLd([
    { name: "Evntly", path: "/" },
    { name: `${heading} in ${LAUNCH_CITY}`, path },
  ]);
  const itemList = vendorItemListJsonLd(`${title} in ${LAUNCH_CITY}`, realListings(vendors));
  const areas = listingLocalities(vendors);
  const real = realListings(vendors);
  const hasPriceGuide =
    buildPriceGuide(category, real, await getPackagePrices(real.map((v) => v.id))) != null;
  const tips = categoryTips(category);
  const faqs = categoryFaqs(category);
  // "event decorators", but "DJs" and "MCs" keep their capitals.
  const lower = heading
    .split(" ")
    .map((w) => (/^(DJs|MCs)$/.test(w) ? w : w.toLowerCase()))
    .join(" ");

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <script
        type="application/ld+json"
        // Vendor names are user-supplied — see serializeJsonLd.
        dangerouslySetInnerHTML={{ __html: serializeJsonLd([breadcrumbs, itemList]) }}
      />
      <nav aria-label="Breadcrumb" className="mb-3 text-sm text-muted-foreground">
        <Link href="/" className="hover:text-foreground">Home</Link>
        <span className="mx-1.5">/</span>
        <Link href="/explore" className="hover:text-foreground">Explore</Link>
        <span className="mx-1.5">/</span>
        <span className="text-foreground">{heading}</span>
      </nav>
      <h1 className="mb-2 text-2xl font-bold md:text-3xl">
        {title} in {LAUNCH_CITY}
      </h1>
      <p className="mb-6 max-w-2xl text-muted-foreground">{categoryIntro(category)}</p>
      {areas.length > 0 && (
        <p className="-mt-3 mb-6 max-w-2xl text-sm text-muted-foreground">
          Listed {lower} are based in {areas.join(", ")}. Open a profile to see the areas they cover.
        </p>
      )}

      {hasPriceGuide && (
        <p className="-mt-3 mb-6 text-sm">
          <Link href={priceGuidePath(category)} className="font-medium text-primary hover:underline">
            {priceGuideHeading(category)} See real prices &rarr;
          </Link>
        </p>
      )}

      {vendors.length > 0 ? (
        <ExploreResults
          vendors={vendors}
          savedVendorIds={session?.profile?.saved_providers ?? []}
          isAuthenticated={!!session}
        />
      ) : (
        <div className="rounded-xl border border-border/60 p-6">
          <p className="font-semibold">No {heading.toLowerCase()} are listed yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            <Link href="/plan" className="text-primary hover:underline">
              Tell us about your event
            </Link>{" "}
            and let vendors come to you, or{" "}
            <Link href="/explore" className="text-primary hover:underline">
              browse every vendor
            </Link>
            .
          </p>
        </div>
      )}

      <div className="mt-12 grid gap-8 md:grid-cols-2">
        {tips.length > 0 && (
          <section>
            <h2 className="mb-3 text-lg font-semibold">Before you book {lower}</h2>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {tips.map((tip) => (
                <li key={tip} className="flex gap-2">
                  <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h2 className="mb-3 text-lg font-semibold">How quotes work on Evntly</h2>
          <ol className="space-y-2 text-sm text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">1. Compare profiles.</span> Each listing shows photos,
              packages, prices (hourly, fixed, from or on request) and the areas the vendor covers.
            </li>
            <li>
              <span className="font-medium text-foreground">2. Request a quote.</span> Tap &ldquo;Book this vendor&rdquo;
              and add your date and details. You&apos;ll need a free account to send it.
            </li>
            <li>
              <span className="font-medium text-foreground">3. Reply and confirm.</span> The vendor answers in Evntly.
              You pay them directly on the terms in their quote, and Evntly doesn&apos;t charge customers a fee.
            </li>
          </ol>
          <p className="mt-3 text-sm text-muted-foreground">
            Not sure who to pick?{" "}
            <Link href="/plan" className="text-primary hover:underline">
              Describe your event
            </Link>{" "}
            and let vendors come to you.
          </p>
        </section>
      </div>

      {faqs.length > 0 && (
        <section className="mt-12 max-w-3xl">
          <h2 className="mb-4 text-lg font-semibold">
            Common questions about booking {lower} in {LAUNCH_CITY}
          </h2>
          <div className="space-y-5">
            {faqs.map((f) => (
              <div key={f.q}>
                <h3 className="font-medium">{f.q}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{f.a}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-12">
        <h2 className="mb-3 text-lg font-semibold">More event vendors in {LAUNCH_CITY}</h2>
        <ul className="flex flex-wrap gap-2">
          {others.map((p) => (
            <li key={p.slug}>
              <Link
                href={p.path}
                className="inline-block rounded-full border border-border/60 px-3 py-1.5 text-sm hover:border-primary/40 hover:text-primary"
              >
                {p.heading}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
