import Link from "next/link";
import { sessionNavRole } from "@/lib/data/account-mode";
import { SWITCH_TARGET, canSwitchMode } from "@/lib/account-mode";
import { Suspense } from "react";
import { ArrowLeftRight, Menu, Store } from "lucide-react";
import { getCurrentUser, getUnreadMessageCount } from "@/lib/data/user";
import { Button } from "@/components/ui/button";
import { NavDrawer } from "@/components/site/nav-drawer";
import { ModeSync } from "@/components/site/mode-sync";
import { HeaderLinks } from "@/components/site/header-links";
import { Logo } from "@/components/site/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { getVendorAttention } from "@/lib/data/vendor-attention";
import { MessagesButton, NotificationsBell } from "@/components/site/header-actions";
import { getCustomerAttention } from "@/lib/data/customer-attention";
import { VendorCta } from "@/components/vendor-journey/vendor-cta";
import { LIST_BUSINESS_LABEL, START_PLANNING_LABEL, START_PLANNING_PATH, listBusinessHref } from "@/lib/entry-points";

// The bar itself (logo, marketplace links) has no data, so it is in the very
// first bytes the server sends. Only the session-dependent buttons on the
// right wait for the session — behind Suspense, so they don't hold up the
// rest of the page.
export function SiteHeader() {
  return (
    <header className="glass-material sticky top-0 z-50 border-b border-border/60 pt-[env(safe-area-inset-top)] print:hidden">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6">
          <Link href="/" aria-label="Evntly home" className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Logo />
          </Link>
          <HeaderLinks />
        </div>

        <Suspense
          fallback={
            <div className="flex items-center gap-1.5">
              <ThemeToggle />
              {/* Holds the menu button's place (phones) until it streams in. */}
              <span className="inline-flex size-11 items-center justify-center text-foreground desk:hidden" aria-hidden>
                <Menu className="size-[22px]" strokeWidth={1.75} />
              </span>
            </div>
          }
        >
          <HeaderActions />
        </Suspense>
      </div>
    </header>
  );
}

// Rendered on the server with the session already known, so the menu for
// the user's role arrives complete — no flash of the wrong navigation.
// Which links appear is presentation only: every page and action checks
// permissions itself.
async function HeaderActions() {
  const session = await getCurrentUser();
  const role = await sessionNavRole(session);
  // Business accounts switch between planning and business (Airbnb-style).
  const switchTo = canSwitchMode(session?.profile?.role) ? SWITCH_TARGET[role === "vendor" ? "planning" : "business"] : null;

  const [unread, attention] = await Promise.all([
    getUnreadMessageCount(),
    role === "vendor" ? getVendorAttention() : role === "customer" ? getCustomerAttention() : null,
  ]);

  return (
    <div className="flex items-center gap-1 sm:gap-1.5">
      {switchTo && <ModeSync rendered={role === "vendor" ? "business" : "planning"} />}
      {/* The account pill, in the top bar at every width: business accounts
          switch between planning and business; customers can add a business
          to the same account. Phones get the short label (the icon says
          "switch"); the full one is the accessible name. */}
      {switchTo ? (
        <Button
          variant="outline"
          className="h-9 gap-1.5 rounded-full px-3 text-[13px] font-semibold md:h-10 md:px-4 md:text-sm"
          nativeButton={false}
          render={
            <Link href={switchTo.href} aria-label={switchTo.label}>
              <ArrowLeftRight className="size-4" strokeWidth={1.9} aria-hidden />
              <span className="sm:hidden">{role === "vendor" ? "Planning" : "Business"}</span>
              <span className="hidden sm:inline">{switchTo.label}</span>
            </Link>
          }
        />
      ) : (
        role === "customer" && (
          <Button
            variant="outline"
            className="h-9 gap-1.5 rounded-full px-3 text-[13px] font-semibold md:h-10 md:px-4 md:text-sm"
            nativeButton={false}
            render={
              <VendorCta href={listBusinessHref("header")} where="header">
                <Store className="hidden size-4 md:block" strokeWidth={1.9} aria-hidden />
                {LIST_BUSINESS_LABEL}
              </VendorCta>
            }
          />
        )
      )}
      {/* Customers have Messages in the phone tab bar; vendors don't. */}
      {role === "vendor" && <MessagesButton unread={unread} />}
      {role === "customer" && (
        <span className="hidden md:contents">
          <MessagesButton unread={unread} />
        </span>
      )}
      {(role === "customer" || role === "vendor") && (
        <NotificationsBell
          notificationCount={attention?.notificationCount ?? 0}
          items={attention?.items ?? []}
          homeHref={role === "vendor" ? "/vendor-dashboard" : "/dashboard"}
          homeLabel={role === "vendor" ? "Home" : "My Events"}
        />
      )}
      {/* Guests: the two journeys side by side, each with one button.
          Businesses get a quiet outlined pill (on phones too, where the
          planning and log-in routes live in the tab bar); planners get the
          coral button. Sign-up happens inside each journey, so there is no
          separate "Sign up" button competing with them. */}
      {!session && (
        <>
          <Button
            variant="outline"
            className="h-9 gap-1.5 rounded-full px-3 text-[13px] font-semibold md:h-10 md:px-4 md:text-sm"
            nativeButton={false}
            render={
              <VendorCta href={listBusinessHref("home_header")} where="home_header">
                <Store className="hidden size-4 md:block" strokeWidth={1.9} aria-hidden />
                {LIST_BUSINESS_LABEL}
              </VendorCta>
            }
          />
          <div className="hidden items-center gap-1.5 md:flex">
            <Button variant="ghost" nativeButton={false} render={<Link href="/login">Log in</Link>} />
            <Button nativeButton={false} render={<Link href={START_PLANNING_PATH}>{START_PLANNING_LABEL}</Link>} />
          </div>
        </>
      )}
      {/* Signed in on a phone the top bar is full: the theme switch moves into the menu. */}
      <ThemeToggle className={session ? "hidden md:inline-flex" : undefined} />
      <NavDrawer
        role={role}
        switchTo={switchTo}
        name={session?.displayName}
        email={session?.user.email}
        unread={unread}
      />
    </div>
  );
}
