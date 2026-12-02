import Link from "next/link";
import { Illustration } from "@/components/illustration";
import { ArrowLeftRight, ChevronRight } from "lucide-react";
import { VendorCta } from "@/components/vendor-journey/vendor-cta";
import { SWITCH_TARGET, type AccountMode } from "@/lib/account-mode";
import { LIST_BUSINESS_LABEL, listBusinessHref } from "@/lib/entry-points";

/**
 * The planning ↔ business switch on the Profile pages: a floating pill,
 * centred and pinned just above the phone tab bar; on wider screens it sticks
 * to the bottom of the profile column (centred on the column, not the window,
 * which has a sidebar). Render it LAST in the page so sticking works.
 * Opening the target area selects the mode (lib/account-mode.ts);
 * presentation only. Pages that render it add bottom padding (pb-28).
 */
export function ModeSwitchPill({ to }: { to: AccountMode }) {
  const target = SWITCH_TARGET[to];
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar-height)+var(--consent-h,0px)+0.75rem)] z-30 flex justify-center px-4 md:sticky md:inset-x-auto md:bottom-8 md:mt-8 md:px-0 print:hidden">
      <Link
        href={target.href}
        className="pointer-events-auto inline-flex h-12 items-center gap-2 rounded-full bg-foreground px-6 text-[15px] font-semibold text-background shadow-[0_3px_0_#000,0_10px_24px_-6px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.18)] outline-none transition-transform duration-150 ease-standard focus-visible:ring-2 focus-visible:ring-ring active:translate-y-[3px] active:shadow-[0_0_0_#000,0_4px_10px_-4px_rgba(0,0,0,0.3)] dark:shadow-[0_3px_0_#9a9aa3,0_10px_24px_-6px_rgba(0,0,0,0.5)]"
      >
        <ArrowLeftRight className="size-[18px]" strokeWidth={2} aria-hidden />
        {target.label}
      </Link>
    </div>
  );
}

/**
 * Customers: add a business to the same account. A raised card in the
 * profile, under the identity card and shortcuts.
 */
export function ListBusinessCard() {
  return (
    <VendorCta
      href={listBusinessHref("profile")}
      where="profile"
      className="surface-raised lift press-3d mb-6 flex items-center gap-4 rounded-card p-5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Illustration name="list-business" className="size-20 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-[17px] font-semibold">{LIST_BUSINESS_LABEL}</span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          Run an event business? List it free on this same account and get quote requests from people planning events.
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </VendorCta>
  );
}
