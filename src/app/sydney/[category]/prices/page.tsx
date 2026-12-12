import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getPackagePrices, searchVendors } from "@/lib/data/vendors";
import { LAUNCH_CITY, type VendorCategory } from "@/lib/config";
import { formatAudDollars } from "@/lib/payments/money";
import { serializeJsonLd } from "@/lib/json-ld";
import { breadcrumbJsonLd, categoryPages, pageMetadata, realListings, vendorItemListJsonLd } from "@/lib/seo";
import {
  buildPriceGuide,
  priceFactors,
  priceGuideHeading,
  priceGuidePath,
  priceGuideSummary,
  priceGuideTitle,
} from "@/lib/price-guide";

// /sydney/photographers/prices: what vendors listed on Evntly actually
// charge, from the prices on their own listings. A category without enough
// priced listings has no guide (404), so there's never a thin or made-up page.
export const dynamicParams = false;

export function generateStaticParams() {
  return categoryPages().map((p) => ({ category: p.slug }));
}

const guideFor = cache(async (category: VendorCategory) => {
  const vendors = realListings(await searchVendors({ category }));
  const packages = await getPackagePrices(vendors.map((v) => v.id));
  return buildPriceGuide(category, vendors, packages);
});

function lowerPlural(heading: string) {
  // "event decorators", but "DJs" and "MCs" keep their capitals.
  return heading
    .split(" ")
    .map((w) => (/^(DJs|MCs)$/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}

export async function generateMetadata({ params }: PageProps<"/sydney/[category]/prices">): Promise<Metadata> {
  const { category: slug } = await params;
  const page = categoryPages().find((p) => p.slug === slug);
  if (!page) return {};
  const guide = await guideFor(page.category);
  if (!guide) return {};
  return pageMetadata({
    title: priceGuideTitle(page.category),
    description: `${priceGuideSummary(guide, lowerPlural(page.heading))} Compare packages and request quotes.`,
    path: priceGuidePath(page.category),
    type: "article",
  });
}

const dollars = (n: number) => formatAudDollars(n);

export default async function PriceGuidePage({ params }: PageProps<"/sydney/[category]/prices">) {
  const { category: slug } = await params;
  // Everything rendered comes from the fixed list of category pages.
  const page = categoryPages().find((p) => p.slug === slug);
  if (!page) notFound();
  const guide = await guideFor(page.category);
  if (!guide) notFound();

  const { category, heading, path } = page;
  const lower = lowerPlural(heading);
  const guidePath = priceGuidePath(category);
  const updated = new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Australia/Sydney",
  }).format(new Date());

  const jsonLd = [
    breadcrumbJsonLd([
      { name: "Evntly", path: "/" },
      { name: `${heading} in ${LAUNCH_CITY}`, path },
      { name: priceGuideTitle(category), path: guidePath },
    ]),
    vendorItemListJsonLd(priceGuideTitle(category), guide.rows),
  ];

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <script
        type="application/ld+json"
        // Vendor names are user-supplied — see serializeJsonLd.
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <nav aria-label="Breadcrumb" className="mb-3 text-sm text-muted-foreground">
        <Link href="/" className="hover:text-foreground">Home</Link>
        <span className="mx-1.5">/</span>
        <Link href={path} className="hover:text-foreground">{heading}</Link>
        <span className="mx-1.5">/</span>
        <span className="text-foreground">Prices</span>
      </nav>
      <h1 className="mb-3 text-2xl font-bold md:text-3xl">{priceGuideHeading(category)}</h1>
      <p className="max-w-2xl text-lg">{priceGuideSummary(guide, lower)}</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Based on the prices {lower} show on their Evntly listings, as of {updated}.
        {guide.quoteOnlyCount > 0 &&
          ` ${guide.quoteOnlyCount} ${guide.quoteOnlyCount === 1 ? "listing quotes" : "listings quote"} on request only and ${guide.quoteOnlyCount === 1 ? "isn't" : "aren't"} included.`}
      </p>

      <dl className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border/60 p-4">
          <dt className="text-sm text-muted-foreground">Lowest starting price</dt>
          <dd className="mt-1 text-2xl font-semibold">{dollars(guide.starting.min)}</dd>
        </div>
        <div className="rounded-xl border border-border/60 p-4">
          <dt className="text-sm text-muted-foreground">Middle starting price</dt>
          <dd className="mt-1 text-2xl font-semibold">{dollars(guide.starting.median)}</dd>
        </div>
        <div className="rounded-xl border border-border/60 p-4">
          <dt className="text-sm text-muted-foreground">Highest starting price</dt>
          <dd className="mt-1 text-2xl font-semibold">{dollars(guide.starting.max)}</dd>
        </div>
      </dl>
      {guide.packages && guide.packages.count >= 3 && (
        <p className="mt-4 text-sm text-muted-foreground">
          Across {guide.packages.count} packages, prices run from {dollars(guide.packages.min)} to{" "}
          {dollars(guide.packages.max)}, with a middle price of {dollars(guide.packages.median)}.
        </p>
      )}

      <section className="mt-10">
        <h2 className="mb-3 text-lg font-semibold">
          Prices by vendor
        </h2>
        <div className="overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Vendor</th>
                <th scope="col" className="px-4 py-2 font-medium">Starting price</th>
                <th scope="col" className="px-4 py-2 font-medium">Hourly rate</th>
                <th scope="col" className="px-4 py-2 font-medium">Packages</th>
              </tr>
            </thead>
            <tbody>
              {guide.rows.map((r) => (
                <tr key={r.id} className="border-t border-border/60">
                  <td className="px-4 py-2">
                    <Link href={`/vendor/${r.id}`} className="text-primary hover:underline">{r.name}</Link>
                  </td>
                  <td className="px-4 py-2">{dollars(r.startingPrice)}</td>
                  <td className="px-4 py-2">{r.hourlyRate ? `${dollars(r.hourlyRate)}/hr` : "–"}</td>
                  <td className="px-4 py-2">
                    {r.packageRange
                      ? r.packageRange[0] === r.packageRange[1]
                        ? dollars(r.packageRange[0])
                        : `${dollars(r.packageRange[0])}–${dollars(r.packageRange[1])}`
                      : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Starting price is the lowest price on the listing: a package, a fixed or &ldquo;from&rdquo; price, or an
          hourly rate times the vendor&apos;s minimum hours. Final prices depend on your event; the vendor confirms
          theirs in a quote.
        </p>
      </section>

      <section className="mt-10">
        <h2 className="mb-3 text-lg font-semibold">What changes the price</h2>
        <ul className="space-y-2 text-sm text-muted-foreground">
          {priceFactors(category).map((f) => (
            <li key={f} className="flex gap-2">
              <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
              <span>{f}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10 rounded-xl border border-border/60 p-6">
        <h2 className="text-lg font-semibold">Get an exact price</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Open a profile to see what each package includes, then request a quote with your date and details. Evntly
          doesn&apos;t charge customers a fee.
        </p>
        <div className="mt-4 flex flex-wrap gap-3 text-sm">
          <Link href={path} className="rounded-full bg-primary px-4 py-2 font-medium text-primary-foreground">
            Compare {lower} in {LAUNCH_CITY}
          </Link>
          <Link href="/plan" className="rounded-full border border-border/60 px-4 py-2 hover:border-primary/40">
            Describe your event
          </Link>
        </div>
      </section>
    </div>
  );
}
