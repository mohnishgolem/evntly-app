"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, Loader2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { QuoteReplyFields, toQuoteReply, useQuoteReplyForm } from "@/components/quote-reply-fields";
import { createQuoteLink, withdrawQuoteLink } from "@/lib/actions/quote-links";
import { earliestEventDate } from "@/lib/event-dates";
import { formatAudDollars } from "@/lib/payments/money";
import { QUOTE_LINK_STATUS_LABEL, type QuoteLinkDisplayStatus } from "@/lib/quote-links";
import { cn } from "@/lib/utils";

export type QuoteLinkListItem = {
  id: string;
  customer_first_name: string | null;
  event_type: string;
  event_date: string;
  quoted_amount: number;
  first_viewed_at: string | null;
  created_at: string;
  display: QuoteLinkDisplayStatus;
};

const EVENT_TYPES = ["Wedding", "Engagement", "Birthday", "Corporate", "Cultural", "Party"];

const STATUS_CLASS: Record<QuoteLinkDisplayStatus, string> = {
  active: "text-muted-foreground",
  opened: "text-primary",
  saved: "text-primary",
  accepted: "text-success",
  confirmed: "text-success",
  expired: "text-muted-foreground",
  withdrawn: "text-muted-foreground",
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Sydney" });

/**
 * "Send a quote to your own enquiry": the vendor fills in the usual quote
 * form plus the event basics and gets a private link for their own DM,
 * email or text. Below it, every link they've sent and how it's going.
 */
export function QuoteLinkPanel({
  listings,
  links,
  blockedReason,
}: {
  listings: { id: string; name: string }[];
  links: QuoteLinkListItem[];
  blockedReason: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-labelledby="quote-links" className="mb-8">
      <div className="surface-raised rounded-card p-4 sm:p-5">
        <h2 id="quote-links" className="flex items-center gap-2 font-semibold">
          <Link2 className="size-4 text-primary" aria-hidden /> Got an enquiry somewhere else?
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Send them an itemised Evntly quote in one link: paste it into your DM, email or text. They can accept it and book you here.
        </p>
        {blockedReason ? (
          <p className="mt-3 text-sm">{blockedReason}</p>
        ) : open ? (
          <QuoteLinkForm listings={listings} onClose={() => setOpen(false)} />
        ) : (
          <Button className="mt-3" size="lg" onClick={() => setOpen(true)}>
            Send a quote to your own enquiry
          </Button>
        )}
      </div>

      {links.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold text-muted-foreground">Quote links ({links.length})</h3>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {links.map((l) => (
              <QuoteLinkRowItem key={l.id} link={l} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function QuoteLinkRowItem({ link }: { link: QuoteLinkListItem }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canWithdraw = link.display === "active" || link.display === "opened";
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {link.customer_first_name ? `${link.customer_first_name} · ` : ""}
            {link.event_type} on {day(`${link.event_date}T12:00:00Z`)}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {formatAudDollars(link.quoted_amount)} · sent {day(link.created_at)}
            {link.first_viewed_at ? ` · first opened ${day(link.first_viewed_at)}` : ""}
          </p>
        </div>
        <span className={cn("shrink-0 text-sm font-medium", STATUS_CLASS[link.display])}>{QUOTE_LINK_STATUS_LABEL[link.display]}</span>
      </div>
      {canWithdraw && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {confirm ? (
            <>
              <span className="text-sm">Withdraw this quote? The link will stop working.</span>
              <Button
                size="lg"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const res = await withdrawQuoteLink(link.id);
                    if (res.error) setError(res.error);
                    else router.refresh();
                  })
                }
              >
                Withdraw
              </Button>
              <Button size="lg" variant="ghost" disabled={pending} onClick={() => setConfirm(false)}>
                Keep
              </Button>
            </>
          ) : (
            <Button size="lg" variant="ghost" onClick={() => setConfirm(true)}>
              Withdraw
            </Button>
          )}
          {error && <span className="text-sm text-destructive-text">{error}</span>}
        </div>
      )}
    </li>
  );
}

function QuoteLinkForm({ listings, onClose }: { listings: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter();
  const { form, set } = useQuoteReplyForm();
  const [event, setEvent] = useState({ vendorId: listings[0]?.id ?? "", firstName: "", eventType: "", eventDate: "", suburb: "", guests: "", hours: "" });
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ url: string; message: string } | null>(null);
  const setE = (key: keyof typeof event) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setEvent((v) => ({ ...v, [key]: e.target.value }));

  function submit() {
    setError(null);
    const parsed = toQuoteReply(form);
    if ("error" in parsed) return setError(parsed.error);
    const guests = Number(event.guests);
    const hours = event.hours.trim() ? Number(event.hours) : undefined;
    if (!event.eventType.trim() || !event.eventDate || !event.suburb.trim()) return setError("Add the event type, date and suburb.");
    if (!Number.isFinite(guests) || guests < 1 || (hours !== undefined && !Number.isFinite(hours))) return setError("Check the guests and hours.");
    startTransition(async () => {
      const res = await createQuoteLink(event.vendorId, {
        event: { eventType: event.eventType, eventDate: event.eventDate, location: event.suburb, estimatedGuests: guests, estimatedHours: hours },
        reply: parsed.reply,
        note: form.note,
        customerFirstName: event.firstName,
      });
      if (res?.error || !res?.url) return setError(res?.error ?? "Couldn't create the link. Please try again.");
      setCreated({ url: res.url, message: res.message ?? res.url });
      router.refresh();
    });
  }

  if (created) return <CreatedLink {...created} onDone={onClose} />;

  return (
    <div className="mt-4 space-y-3">
      {listings.length > 1 && (
        <div className="space-y-1">
          <Label htmlFor="ql-listing">Listing</Label>
          <select id="ql-listing" className="h-11 w-full rounded-md border border-input bg-transparent px-3 text-sm md:h-9" value={event.vendorId} onChange={setE("vendorId")}>
            {listings.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="ql-name">Customer&apos;s first name (optional)</Label>
          <Input id="ql-name" className="h-11 md:h-9" maxLength={40} autoComplete="off" value={event.firstName} onChange={setE("firstName")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ql-type">Event type</Label>
          <Input id="ql-type" className="h-11 md:h-9" list="ql-types" maxLength={80} value={event.eventType} onChange={setE("eventType")} />
          <datalist id="ql-types">
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ql-date">Event date</Label>
          <Input id="ql-date" className="h-11 md:h-9" type="date" min={earliestEventDate()} value={event.eventDate} onChange={setE("eventDate")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ql-suburb">Suburb</Label>
          <Input id="ql-suburb" className="h-11 md:h-9" maxLength={200} placeholder="e.g. Mosman (not a street address)" value={event.suburb} onChange={setE("suburb")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ql-guests">Guests</Label>
          <Input id="ql-guests" className="h-11 md:h-9" inputMode="numeric" value={event.guests} onChange={setE("guests")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ql-hours">Event hours (optional)</Label>
          <Input id="ql-hours" className="h-11 md:h-9" inputMode="decimal" value={event.hours} onChange={setE("hours")} />
        </div>
      </div>

      <div className="space-y-3 rounded-xl bg-secondary p-3 sm:p-4">
        <QuoteReplyFields idPrefix="ql" form={form} set={set} />
        <div className="space-y-1.5">
          <Label htmlFor="ql-note">Message to the customer (optional)</Label>
          <Textarea id="ql-note" rows={2} placeholder="e.g. Thanks for getting in touch" value={form.note} onChange={set("note")} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Don&apos;t add their email or phone: Evntly only needs what&apos;s in the quote. The link works for 30 days, or until the event.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={pending || !form.amount} onClick={submit}>
          {pending && <Loader2 className="animate-spin" aria-hidden />} Create quote link
        </Button>
        <Button size="lg" variant="ghost" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function CreatedLink({ url, message: initial, onDone }: { url: string; message: string; onDone: () => void }) {
  const [message, setMessage] = useState(initial);
  const [copied, setCopied] = useState<"link" | "message" | null>(null);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function copy(what: "link" | "message") {
    try {
      await navigator.clipboard.writeText(what === "link" ? url : message);
      setCopied(what);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="mt-4 space-y-3" role="status">
      <p className="font-semibold">Your quote link is ready</p>
      <div className="flex gap-2">
        <Input readOnly value={url} aria-label="Quote link" className="h-11 md:h-9" onFocus={(e) => e.currentTarget.select()} />
        <Button size="lg" variant="outline" onClick={() => copy("link")}>
          {copied === "link" ? <Check aria-hidden /> : <Copy aria-hidden />} Copy
        </Button>
        {canShare && (
          <Button size="lg" variant="outline" onClick={() => navigator.share({ text: message }).catch(() => {})}>
            <Share2 aria-hidden /> Share
          </Button>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="ql-message">Suggested message (edit it if you like)</Label>
        <Textarea id="ql-message" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        <Button size="lg" variant="ghost" onClick={() => copy("message")}>
          {copied === "message" ? <Check aria-hidden /> : <Copy aria-hidden />} Copy message
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        For your customer&apos;s privacy we can only show this link once. If it gets lost, withdraw it below and send a new one.
      </p>
      <Button size="lg" variant="raised" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
