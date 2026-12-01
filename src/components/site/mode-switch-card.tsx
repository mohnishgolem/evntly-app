import Link from "next/link";
import { ArrowLeftRight, ChevronRight, Store } from "lucide-react";
import { VendorCta } from "@/components/vendor-journey/vendor-cta";
import { SWITCH_TARGET, type AccountMode } from "@/lib/account-mode";
import { LIST_BUSINESS_LABEL, listBusinessHref } from "@/lib/entry-points";

const DETAIL: Record<AccountMode, string> = {
  planning: "Plan your own events on this account: quotes, bookings, saved vendors.",
  business: "Your listing, leads and bookings.",
};

const CARD =
  "mb-6 flex min-h-16 items-center gap-3 rounded-2xl bg-foreground px-4 py-4 text-background outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The account switch on the profile pages (Airbnb-style). Business accounts
 * get "Switch to planning / business" (opening that area selects the mode);
 * everyone else gets "List your business", which adds a business to the same
 * account. Presentation only, like the mode itself.
 */
export function ModeSwitchCard({ to }: { to: AccountMode | "list" }) {
  if (to === "list") {
    return (
      <VendorCta href={listBusinessHref("profile")} where="profile" className={CARD}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background/15">
          <Store className="size-5" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{LIST_BUSINESS_LABEL}</span>
          <span className="block text-sm text-background/70">Free, on this same account. Switch between planning and business any time.</span>
        </span>
        <ChevronRight className="size-4 text-background/60" aria-hidden />
      </VendorCta>
    );
  }
  const target = SWITCH_TARGET[to];
  return (
    <Link href={target.href} className={CARD}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background/15">
        <ArrowLeftRight className="size-5" strokeWidth={1.75} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{target.label}</span>
        <span className="block text-sm text-background/70">{DETAIL[to]}</span>
      </span>
      <ChevronRight className="size-4 text-background/60" aria-hidden />
    </Link>
  );
}
