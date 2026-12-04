import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarDays, Lock, MapPin, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { QuoteLinkActions, QuoteLinkViewBeacon } from "@/components/quote-link/quote-link-actions";
import { createClient } from "@/lib/supabase/server";
import { categoryLabel } from "@/lib/config";
import { maskContactInfo } from "@/lib/contact-reveal";
import { formatAud, formatAudDollars } from "@/lib/payments/money";
import { QUOTE_LINK_SOURCE, quoteLinkDisplayStatus, quoteLinkPath, quoteLinksMode } from "@/lib/quote-links";
import { claimedQuoteState, quoteLinkByToken, type QuoteLinkRow, type QuoteLinkVendor } from "@/lib/data/quote-links";
import { claimedQuoteView } from "@/lib/quote-link-claimed";

// Per request, never cached: the page depends on the link's live status and
// the visitor's session (Cache-Control: no-store is set in next.config.ts).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your quote",
  robots: { index: false, follow: false },
  // The link is a secret: never send it on to other sites (the response
  // carries Referrer-Policy: no-referrer too, see next.config.ts).
  referrer: "no-referrer",
};

// A quote a vendor sent their own enquirer (docs/product/vendor-quote-link.md).
// Anyone with the link can read it; saving or accepting needs an account
// and is a POST. Rendering this page never writes anything: views are
// counted by a beacon from a real browser, so link previews (WhatsApp,
// iMessage, Instagram) and HEAD requests aren't counted. Nothing here goes
// to Meta (the pixel stays off on pages with a quote token).
export default async function QuoteLinkPage({ params }: { params: Promise<{ token: string }> }) {
  if (quoteLinksMode() === "off") notFound();
  const { token } = await params;
  const found = await quoteLinkByToken(token);
  if (!found) {
    return (
      <Message title="This quote link doesn't work">
        Check you copied the whole link from the vendor&apos;s message, or ask them to send it again.
      </Message>
    );
  }

  const { link, vendor } = found;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const vendorName = vendor?.name ?? "The vendor";
  const profileHref = vendor ? `/vendor/${encodeURIComponent(vendor.id)}?src=${QUOTE_LINK_SOURCE}` : "/explore";
  const listingLive = vendor?.status === "approved" && !vendor.is_demo;
  const isVendor = user?.id === link.vendor_user_id;
  const expired = quoteLinkDisplayStatus(link) === "expired";

  if (link.status === "claimed") {
    if (user && user.id === link.claimed_by) {
      // Where the saved quote is now (accepting re-renders this page on the
      // server, so never offer to accept an accepted quote again).
      const view = claimedQuoteView(await claimedQuoteState(link.quote_request_id), vendorName, { formatDate: sydneyDate });
      return (
        <Message title={view.title} profileHref={profileHref} vendorName={vendorName}>
          {view.body}
          <Button className="mt-6" size="lg" nativeButton={false} render={<a href={view.cta.href} />}>
            {view.cta.label}
          </Button>
        </Message>
      );
    }
    return (
      <Message title="This quote has already been saved" profileHref={profileHref} vendorName={vendorName}>
        It was saved to an Evntly account, so the link can&apos;t be used again. If that wasn&apos;t you, ask {vendorName} for a new quote.
      </Message>
    );
  }
  if (link.status === "withdrawn") {
    return (
      <Message title="This quote has been withdrawn" profileHref={profileHref} vendorName={vendorName}>
        {vendorName} has withdrawn this quote, so it can&apos;t be accepted. You can still ask them for a new one.
      </Message>
    );
  }
  if (expired) {
    return (
      <Message title="This quote has expired" profileHref={profileHref} vendorName={vendorName}>
        Quotes on Evntly last 30 days, or until the event. Ask {vendorName} for a new one.
      </Message>
    );
  }
  if (!listingLive) {
    return (
      <Message title="This vendor isn't taking bookings on Evntly right now">
        This quote can&apos;t be accepted at the moment. Get in touch with the vendor directly.
      </Message>
    );
  }

  const returnPath = quoteLinkPath(token);
  const signUpHref = `/signup?next=${encodeURIComponent(returnPath)}`;
  const logInHref = `/login?next=${encodeURIComponent(returnPath)}`;

  return (
    <div className="min-h-full bg-canvas">
      {!isVendor && <QuoteLinkViewBeacon token={token} />}
      <div className="mx-auto grid max-w-4xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_320px] lg:py-12">
        <div className="min-w-0">
          {isVendor && (
            <p className="mb-4 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
              This is your quote link, shown the way your customer sees it. Send it to them in your own message.
            </p>
          )}
          <VendorHeader vendor={vendor!} profileHref={profileHref} />
          <h1 className="mt-6 text-[28px] leading-tight font-bold tracking-tight sm:text-[34px]">
            {link.customer_first_name ? `Quote for ${maskContactInfo(link.customer_first_name)}` : "Your quote"}
          </h1>
          <EventLine link={link} />
          <QuoteDetails link={link} />
        </div>

        <aside className="lg:pt-2">
          <div className="surface-raised rounded-card p-5 lg:sticky lg:top-24">
            <p className="text-sm text-muted-foreground">Total</p>
            <p className="text-3xl font-bold tabular-nums">{formatAudDollars(link.quoted_amount)}</p>
            {link.deposit_cents != null && <p className="mt-1 text-sm text-muted-foreground">Deposit {formatAud(link.deposit_cents)}</p>}
            <p className="mt-3 text-sm text-muted-foreground">Accept by {sydneyDate(link.expires_at)}. Saving it keeps this date.</p>
            <div className="mt-5">
              {isVendor ? null : user ? (
                <QuoteLinkActions token={token} vendorName={vendorName} signUpHref={signUpHref} acceptBy={sydneyDate(link.expires_at)} />
              ) : (
                // Plain links (a full page load): the sign-in pages return here.
                <div className="space-y-3">
                  <Button size="lg" className="w-full" nativeButton={false} render={<a href={signUpHref} />}>
                    Accept quote
                  </Button>
                  <Button size="lg" variant="raised" className="w-full" nativeButton={false} render={<a href={signUpHref} />}>
                    Save to my account
                  </Button>
                  <p className="text-center text-sm text-muted-foreground">
                    You&apos;ll need a free Evntly account.{" "}
                    <a href={logInHref} className="font-medium text-foreground underline underline-offset-2">
                      Log in
                    </a>{" "}
                    if you have one.
                  </p>
                </div>
              )}
            </div>
            <p className="mt-4 flex gap-2 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Accepting sends {vendorName} a booking request on Evntly. They confirm it, and Evntly&apos;s{" "}
              <a href="/cancellation-refund-dispute-policy" target="_blank" rel="noopener" className="underline underline-offset-2">
                cancellation policy
              </a>{" "}
              applies alongside the terms above.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function sydneyDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "long", year: "numeric" });
}

function eventDate(day: string) {
  // A calendar day ("YYYY-MM-DD"), shown as written.
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

function VendorHeader({ vendor, profileHref }: { vendor: QuoteLinkVendor; profileHref: string }) {
  return (
    <div className="flex items-center gap-3">
      <Avatar size="lg" className="size-12">
        {vendor.avatar_url && <AvatarImage src={vendor.avatar_url} alt="" />}
        <AvatarFallback>{vendor.name.slice(0, 1).toUpperCase()}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="truncate font-semibold">{vendor.name}</p>
        <p className="text-sm text-muted-foreground">
          {[vendor.service_type ? categoryLabel(vendor.service_type) : null, vendor.city].filter(Boolean).join(" · ")}
          {" · "}
          <a href={profileHref} className="underline underline-offset-2">
            See their profile
          </a>
        </p>
      </div>
    </div>
  );
}

function EventLine({ link }: { link: QuoteLinkRow }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
      <li className="flex items-center gap-1.5">
        <CalendarDays className="size-4" aria-hidden /> {maskContactInfo(link.event_type)} · {eventDate(link.event_date)}
      </li>
      <li className="flex items-center gap-1.5">
        <MapPin className="size-4" aria-hidden /> {maskContactInfo(link.suburb)}
      </li>
      <li className="flex items-center gap-1.5">
        <Users className="size-4" aria-hidden /> About {link.estimated_guests} guests
      </li>
    </ul>
  );
}

// Vendor-entered text is plain text (React escapes it) with contact details
// masked, like other quote and message text before a booking.
function QuoteDetails({ link }: { link: QuoteLinkRow }) {
  const rows: [string, string][] = [];
  if (link.coverage_hours != null) rows.push(["Hours of coverage", `${Number(link.coverage_hours)}`]);
  if (link.travel_fee_cents != null) rows.push(["Travel (included in the total)", formatAud(link.travel_fee_cents)]);
  if (link.deposit_cents != null) rows.push(["Deposit", formatAud(link.deposit_cents)]);
  if (link.delivery_days != null) rows.push(["Delivery", `${link.delivery_days} ${link.delivery_days === 1 ? "day" : "days"} after the event`]);
  return (
    <div className="mt-8 space-y-6">
      {link.vendor_note && (
        <blockquote className="rounded-2xl border-l-4 border-primary bg-card px-4 py-3 text-[15px] whitespace-pre-line">{maskContactInfo(link.vendor_note)}</blockquote>
      )}
      <dl className="divide-y divide-border rounded-2xl border border-border">
        <div className="flex justify-between gap-4 px-4 py-3">
          <dt className="font-medium">Total</dt>
          <dd className="font-semibold tabular-nums">{formatAudDollars(link.quoted_amount)}</dd>
        </div>
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 px-4 py-3 text-sm">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {link.inclusions.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">What&apos;s included</h2>
          <ul className="list-disc space-y-1 pl-5 text-[15px]">
            {link.inclusions.map((item, i) => (
              <li key={i}>{maskContactInfo(item)}</li>
            ))}
          </ul>
        </section>
      )}
      {link.service_description && (
        <section>
          <h2 className="mb-2 font-semibold">About the service</h2>
          <p className="text-[15px] whitespace-pre-line">{maskContactInfo(link.service_description)}</p>
        </section>
      )}
      <section>
        <h2 className="mb-2 font-semibold">Cancellation terms</h2>
        <p className="text-[15px] whitespace-pre-line">
          {link.cancellation_terms ? maskContactInfo(link.cancellation_terms) : "The vendor hasn't added their own terms. Evntly's cancellation policy applies."}
        </p>
      </section>
    </div>
  );
}

function Message({
  title,
  children,
  profileHref,
  vendorName,
}: {
  title: string;
  children: React.ReactNode;
  profileHref?: string;
  vendorName?: string;
}) {
  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <h1 className="text-title">{title}</h1>
      <div className="mt-3 text-muted-foreground">{children}</div>
      {profileHref && vendorName && (
        <p className="mt-6">
          <a href={profileHref} className="font-medium text-foreground underline underline-offset-2">
            See {vendorName}&apos;s profile
          </a>
        </p>
      )}
    </div>
  );
}
