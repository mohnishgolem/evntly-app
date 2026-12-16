"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeHref, NAV_SETS, type NavSetName } from "@/lib/nav";
import { cn } from "@/lib/utils";

// iOS-style bottom tab bar for phones. A same-height spacer keeps the last
// bit of every page (and the footer) clear of it. The bar sits above the
// home indicator (safe-area inset, at least 8px) and is inset from the
// sides so the outer tabs clear the screen's rounded corners.
// One-task screens: no app navigation. /auth/confirm is the one-tap page the
// sign-in and confirm emails open (part of the claim journey).
const FOCUSED = ["/become-a-vendor/start", "/become-a-vendor/claim", "/become-a-vendor/sign-in", "/become-a-vendor/save", "/become-a-vendor/saved", "/auth/confirm"];

export function TabBar({
  nav = "customer",
  unread = 0,
  leads = 0,
}: {
  nav?: Extract<NavSetName, "customer" | "customerTabs" | "guestTabs" | "vendor">;
  unread?: number;
  leads?: number;
}) {
  const pathname = usePathname();
  const items = NAV_SETS[nav];
  // The focused claim journey: no app tabs (they covered the claim button and
  // offered exits mid-claim). The logo still goes home; the claim page says
  // how long the link keeps working.
  if (FOCUSED.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  const current = activeHref(pathname, items);

  return (
    <>
      <div aria-hidden className="h-[calc(var(--tabbar-height)+var(--consent-h,0px))] md:hidden print:hidden" />
      <nav
        aria-label="Main"
        className="glass-material glass-edge-top fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden print:hidden"
      >
        <ul className={cn("mx-auto grid h-14 max-w-md", items.length === 5 ? "grid-cols-5" : "grid-cols-4")}>
          {items.map((item) => {
            const active = item.href === current;
            const Icon = item.icon;
            const badge = item.badge === "unread" ? unread : item.badge === "leads" ? leads : 0;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium outline-none transition-colors focus-visible:bg-foreground/5",
                    active ? "text-primary-text" : "text-muted-foreground"
                  )}
                >
                  <span className={cn("relative flex h-8 w-12 items-center justify-center rounded-full transition-[background-color,box-shadow] duration-200 ease-standard", active && "surface-pressed")}>
                    <Icon className="size-[22px] transition-transform duration-200 ease-standard group-active:scale-90" strokeWidth={active ? 2.2 : 1.75} aria-hidden />
                    {badge > 0 && (
                      <span className="absolute -top-0.5 right-0.5 min-w-[18px] rounded-full bg-primary px-1 text-center text-[11px] leading-[18px] font-semibold text-primary-foreground">
                        {badge > 99 ? "99+" : badge}
                        <span className="sr-only">{item.badge === "leads" ? " new" : " unread"}</span>
                      </span>
                    )}
                  </span>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
