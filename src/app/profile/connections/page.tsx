import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Users } from "lucide-react";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { categoryLabel } from "@/lib/config";
import { formatEventDate } from "@/lib/email";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initialsFor, parseConnectionBookings } from "@/lib/booking-invites";

export const metadata: Metadata = {
  title: "Connections",
  robots: { index: false, follow: false },
};

// People you share at least one booking with: the people you invited onto
// your bookings, and the people whose bookings you joined.
export default async function ConnectionsPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login?next=/profile/connections");

  const supabase = await createClient();
  const { data: rows } = await supabase.rpc("my_connections");
  const connections = (rows ?? []).map((r) => ({ ...r, bookings: parseConnectionBookings(r.bookings) }));

  return (
    <div className="mx-auto max-w-xl px-4 py-8 sm:px-6 lg:px-8">
      <Link href="/profile" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Profile
      </Link>
      <h1 className="mb-1 text-[28px] font-bold tracking-tight">Connections</h1>
      <p className="mb-6 text-sm text-muted-foreground">People you&apos;re planning bookings with on Evntly.</p>

      {connections.length === 0 ? (
        <div className="surface-raised flex flex-col items-center rounded-2xl px-6 py-10 text-center">
          <span className="mb-4 flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Users className="size-6" aria-hidden />
          </span>
          <h2 className="text-lg font-semibold">No one here yet</h2>
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">
            Planning with your partner, family or a friend? Once you&apos;ve booked a vendor, invite them from the booking
            and they&apos;ll show up here, along with anyone who adds you to theirs.
          </p>
          <Link
            href="/explore"
            className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-primary px-5 font-semibold text-primary-foreground"
          >
            Find vendors
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl surface-raised">
          {connections.map((c) => (
            <li key={c.user_id} className="flex gap-3 px-4 py-3">
              <Avatar size="lg">
                {c.avatar_url && <AvatarImage src={c.avatar_url} alt="" />}
                <AvatarFallback>{initialsFor(c.name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-medium">{c.name}</p>
                <ul className="mt-1 space-y-1">
                  {c.bookings.map((b) => (
                    <li key={b.id}>
                      <Link
                        href={`/bookings/${encodeURIComponent(b.id)}`}
                        className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground"
                      >
                        {b.provider_name ?? categoryLabel(b.service_type ?? "")} · {formatEventDate(b.event_date)}
                        {b.status === "cancelled" ? " (cancelled)" : ""}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
