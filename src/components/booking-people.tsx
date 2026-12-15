"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Share2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { CopyLinkField } from "@/components/copy-link-field";
import {
  createBookingInvite,
  leaveBooking,
  removeBookingMember,
  revokeBookingInvite,
} from "@/lib/actions/connections";
import { INVITE_DAYS, MAX_BOOKING_MEMBERS, initialsFor } from "@/lib/booking-invites";

export type BookingPerson = { user_id: string; name: string; avatar_url: string | null; is_me: boolean; role?: string };
export type OpenInvite = { id: string; email: string | null; expires_at: string };

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
}

/**
 * "Planning together" on a booking page. The customer invites and removes
 * people; a member sees who else is in and can leave; the vendor just sees
 * who is in the thread. The database decides what each of them may do.
 */
export function BookingPeople({
  role,
  bookingId,
  vendorName,
  people,
  invites = [],
  canInvite = false,
}: {
  role: "customer" | "member" | "vendor";
  bookingId: string;
  vendorName: string;
  people: BookingPerson[];
  invites?: OpenInvite[];
  canInvite?: boolean;
}) {
  // Members also see the customer who booked; the customer and vendor see the members.
  const members = people.filter((p) => p.role !== "customer");
  const shown = role === "member" ? people : members;
  if (role === "vendor" && members.length === 0) return null;
  const full = members.length >= MAX_BOOKING_MEMBERS;

  return (
    <section aria-labelledby="people-heading" className="mb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="people-heading" className="text-lg font-semibold">
          Planning together
        </h2>
        {role === "customer" && canInvite && !full && <InviteDialog bookingId={bookingId} vendorName={vendorName} />}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {role === "vendor"
          ? "Your customer added these people. They can read and send messages about this booking. You can remove anyone who shouldn't be here."
          : role === "member"
            ? `You can see this booking and message ${vendorName}. Payments and changes stay with the person who booked.`
            : `Add your partner, family or a friend. They can see this booking and message ${vendorName} with you, but can't pay, change or cancel anything.`}
      </p>

      {(shown.length > 0 || invites.length > 0) && (
        <ul className="mt-4 divide-y divide-border/60 overflow-hidden rounded-2xl surface-raised">
          {shown.map((p) => (
            <li key={p.user_id} className="flex min-h-14 items-center gap-3 px-4 py-2">
              <Avatar>
                {p.avatar_url && <AvatarImage src={p.avatar_url} alt="" />}
                <AvatarFallback>{initialsFor(p.name)}</AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1 truncate text-[15px]">
                {p.name}
                {p.is_me && <span className="text-muted-foreground"> (you)</span>}
                {p.role === "customer" && <span className="text-muted-foreground"> · made this booking</span>}
              </span>
              {(role === "customer" || role === "vendor") && <RemoveButton bookingId={bookingId} person={p} />}
              {role === "member" && p.is_me && <LeaveButton bookingId={bookingId} />}
            </li>
          ))}
          {role === "customer" &&
            invites.map((i) => (
              <li key={i.id} className="flex min-h-14 items-center gap-3 px-4 py-2">
                <Avatar>
                  <AvatarFallback>
                    <UserPlus className="size-4" aria-hidden />
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1 text-sm text-muted-foreground">
                  <span className="block truncate text-foreground">{i.email ?? "Invite link"}</span>
                  Not joined yet · link expires {shortDate(i.expires_at)}
                </span>
                <RevokeButton bookingId={bookingId} inviteId={i.id} />
              </li>
            ))}
        </ul>
      )}
      {role === "customer" && full && (
        <p className="mt-3 text-sm text-muted-foreground">
          This booking has {MAX_BOOKING_MEMBERS} people besides you, the most it can have.
        </p>
      )}
    </section>
  );
}

function InviteDialog({ bookingId, vendorName }: { bookingId: string; vendorName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [result, setResult] = useState<{ url: string; emailed: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function create() {
    setError(null);
    startTransition(async () => {
      const res = await createBookingInvite(bookingId, email);
      if (!res || "error" in res) {
        setError(res?.error ?? "Something went wrong. Please try again.");
        return;
      }
      setResult({ url: res.url, emailed: res.emailed });
      router.refresh();
    });
  }

  async function share(url: string) {
    try {
      await navigator.share({ title: "Join my booking on Evntly", text: `Come and plan this with me. Here's our booking with ${vendorName}:`, url });
    } catch {
      // Dismissed, or no share target: the link above can still be copied.
    }
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setEmail("");
      setResult(null);
      setError(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button size="lg" />}>
        <UserPlus aria-hidden /> Invite someone
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite someone to this booking</DialogTitle>
          <DialogDescription>
            They&apos;ll see the booking and your messages with {vendorName} from when they join (not earlier ones),
            and can write in that chat. Paying, changing and cancelling stay with you.
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="grid gap-3">
            {result.emailed && <p role="status">We&apos;ve emailed them the link. You can also share it yourself:</p>}
            <CopyLinkField id="invite-link" label="Invite link" value={result.url} />
            {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
              <Button variant="outline" size="lg" onClick={() => share(result.url)}>
                <Share2 aria-hidden /> Share link
              </Button>
            )}
            <p className="text-xs text-muted-foreground">
              The link works once and expires in {INVITE_DAYS} days. Anyone with it can join, so send it only to the person
              you&apos;re inviting.
            </p>
          </div>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="invite-email">Their email (optional)</Label>
              <Input
                id="invite-email"
                type="email"
                inputMode="email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="min-h-11"
              />
              <p className="text-xs text-muted-foreground">
                Add it and we&apos;ll email the link, and only that address can use it. Or leave it empty and share the link
                yourself.
              </p>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive-text">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? "Creating link…" : email.trim() ? "Send invite" : "Create invite link"}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConfirmAction({
  trigger,
  title,
  description,
  confirmLabel,
  run,
}: {
  trigger: string;
  title: string;
  description: string;
  confirmLabel: string;
  run: () => Promise<{ error?: string } | null | void>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function confirm() {
    setError(null);
    startTransition(async () => {
      const res = await run();
      if (res?.error) {
        setError(res.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" className="min-h-11 px-3" />}>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="lg" disabled={pending} onClick={() => setOpen(false)}>
            Keep
          </Button>
          <Button variant="destructive" size="lg" disabled={pending} onClick={confirm}>
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RemoveButton({ bookingId, person }: { bookingId: string; person: BookingPerson }) {
  return (
    <ConfirmAction
      trigger="Remove"
      title={`Remove ${person.name}?`}
      description="They'll lose access to this booking and its messages straight away. Messages they already sent stay in the chat."
      confirmLabel="Remove"
      run={() => removeBookingMember(bookingId, person.user_id)}
    />
  );
}

function LeaveButton({ bookingId }: { bookingId: string }) {
  return (
    <ConfirmAction
      trigger="Leave"
      title="Leave this booking?"
      description="You won't see the booking or its messages any more. You'd need a new invite to come back."
      confirmLabel="Leave"
      run={() => leaveBooking(bookingId)}
    />
  );
}

function RevokeButton({ bookingId, inviteId }: { bookingId: string; inviteId: string }) {
  return (
    <ConfirmAction
      trigger="Cancel"
      title="Cancel this invite?"
      description="The link will stop working. You can make a new one any time."
      confirmLabel="Cancel invite"
      run={() => revokeBookingInvite(bookingId, inviteId)}
    />
  );
}
