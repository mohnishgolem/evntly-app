import type { Metadata } from "next";
import { Illustration } from "@/components/illustration";
import { redirect } from "next/navigation";
import { PushToggle } from "@/components/push-toggle";
import { getVapidPublicKey } from "@/lib/push";
import Link from "next/link";
import {
  ChevronRight,
  Heart,
  ShieldCheck,
  Settings,
  FileText,
  Store,
  LogOut,
  Ban,
  KeyRound,
  Bell,
  CircleHelp,
  Lock,
  Gift,
} from "lucide-react";
import { getCurrentUser } from "@/lib/data/user";
import { IconTile } from "@/components/ui/icon-tile";
import { sessionNavRole } from "@/lib/data/account-mode";
import { canSwitchMode } from "@/lib/account-mode";
import { ListBusinessCard, ModeSwitchPill } from "@/components/site/mode-switch-card";
import { createClient } from "@/lib/supabase/server";
import { logout } from "@/lib/actions/auth";
import { getReferralSettings } from "@/lib/data/referrals";

export const metadata: Metadata = {
  title: "Profile",
  robots: { index: false, follow: false },
};

function Row({
  icon: Icon,
  label,
  href,
  last,
}: {
  icon: import("lucide-react").LucideIcon;
  label: string;
  href: string;
  last?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent ${last ? "" : "border-b border-border/60"}`}
    >
      <IconTile icon={Icon} />
      <span className="flex-1 text-[15px]">{label}</span>
      <ChevronRight className="size-4 text-muted-foreground/60" />
    </Link>
  );
}

export default async function ProfilePage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login?next=/profile");

  const email = session.user.email as string;
  const supabase = await createClient();

  const [{ count: bookingsCount }, { data: vendorListing }, { data: coPlanners }] = await Promise.all([
    supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("client_user_id", session.user.id),
    supabase.rpc("my_service_providers").select("id").limit(1).maybeSingle(),
    supabase.rpc("my_connections"),
  ]);
  const coPlannerCount = Array.isArray(coPlanners) ? coPlanners.length : 0;

  const [pushPublicKey, referrals] = await Promise.all([getVapidPublicKey(), getReferralSettings()]);
  const savedCount = session.profile?.saved_providers?.length ?? 0;
  const isAdmin = session.profile?.role === "admin";
  // Business accounts switch modes here; customers can add a business.
  const switchTo = canSwitchMode(session.profile?.role)
    ? (await sessionNavRole(session)) === "vendor"
      ? "planning"
      : "business"
    : isAdmin
      ? null
      : "list";
  const label = session.displayName || email;
  const initial = (label ?? "?").charAt(0).toUpperCase();

  return (
    <div className={`mx-auto max-w-xl px-4 pt-8 sm:px-6 lg:px-8 ${switchTo && switchTo !== "list" ? "pb-28 md:pb-8" : "pb-8"}`}>
      <h1 className="mb-6 text-[28px] font-bold tracking-tight">Profile</h1>

      <div className="mb-6 flex flex-col items-center rounded-2xl surface-raised px-4 py-8 text-center">
        <div className="mb-3 flex size-16 items-center justify-center rounded-full bg-primary text-xl font-semibold text-primary-foreground">
          {initial}
        </div>
        <p className="text-lg font-semibold">{session.displayName || "Your account"}</p>
        <p className="text-sm text-muted-foreground">{email}</p>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3">
        <Link
          href="/dashboard/bookings"
          className="rounded-2xl surface-raised press-3d p-4 transition-colors hover:bg-muted/40"
        >
          <Illustration name="bookings" className="mb-2 size-16" />
          <p className="text-sm font-semibold">My Bookings</p>
          <p className="text-sm text-muted-foreground">{bookingsCount ?? 0} total</p>
        </Link>
        <Link href="/saved" className="rounded-2xl surface-raised press-3d p-4 transition-colors hover:bg-muted/40">
          <Illustration name="saved" className="mb-2 size-16" />
          <p className="text-sm font-semibold">Saved Vendors</p>
          <p className="text-sm text-muted-foreground">{savedCount} saved</p>
        </Link>
        <Link
          href="/profile/co-planners"
          className="col-span-2 flex items-center gap-4 rounded-2xl surface-raised press-3d p-4 transition-colors hover:bg-muted/40"
        >
          <Illustration name="my-events" className="size-16 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Co-planners</p>
            <p className="text-sm text-muted-foreground">
              {coPlannerCount > 0
                ? `${coPlannerCount} planning with you`
                : "Plan your event with family and friends"}
            </p>
          </div>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
        </Link>
      </div>

      {switchTo === "list" && <ListBusinessCard />}

      {isAdmin && (
        <Link
          href="/admin"
          className="mb-6 flex items-center gap-3 rounded-2xl bg-foreground px-4 py-4 text-background transition-opacity hover:opacity-90"
        >
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background/15">
            <ShieldCheck className="size-5" strokeWidth={1.75} />
          </div>
          <div className="flex-1">
            <p className="text-[15px] font-semibold">Admin Dashboard</p>
            <p className="text-sm text-background/70">Manage vendors, payouts, and user roles</p>
          </div>
          <ChevronRight className="size-4 text-background/60" />
        </Link>
      )}

      <div className="mb-6">
        <PushToggle publicKey={pushPublicKey} />
      </div>

      <div className="mb-6 overflow-hidden rounded-2xl surface-raised">
        <Row icon={Settings} label="Account settings" href="/dashboard/settings" />
        <Row icon={Bell} label="Notification preferences" href="/dashboard/settings/notifications" />
        <Row icon={Heart} label="Saved vendors" href="/saved" />
        <Row icon={KeyRound} label="Security (two-factor)" href="/profile/security" />
        <Row icon={Ban} label="Blocked people" href="/profile/blocked" last={!vendorListing} />
        {vendorListing && <Row icon={Store} label="My vendor listing" href="/vendor-dashboard" last />}
      </div>

      {referrals.enabled && (
        <div className="mb-6 overflow-hidden rounded-2xl surface-raised">
          <Row icon={Gift} label="Invite friends and vendors" href="/profile/invite" last />
        </div>
      )}

      <div className="mb-6 overflow-hidden rounded-2xl surface-raised">
        <Row icon={CircleHelp} label="Help & support" href="mailto:hello@evntlyapp.com" />
        <Row icon={Lock} label="Privacy policy" href="/privacy-policy" />
        <Row icon={FileText} label="Legal documents" href="/legal" last />
      </div>

      <form action={logout} data-clear-app-cache className="overflow-hidden rounded-2xl surface-raised">
        <button
          type="submit"
          className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-destructive-text transition-colors hover:bg-accent"
        >
          <LogOut className="size-5 shrink-0" strokeWidth={1.75} />
          <span className="flex-1">Log out</span>
          <ChevronRight className="size-4 text-muted-foreground/60" />
        </button>
      </form>

      {switchTo && switchTo !== "list" && <ModeSwitchPill to={switchTo} />}
    </div>
  );
}
