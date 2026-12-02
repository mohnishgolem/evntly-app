"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { modeForPath } from "@/lib/account-mode";

// The header lives in the root layout, which doesn't re-render on
// client-side navigation. When a business account moves into the other
// mode's area (e.g. a sidebar link from My Events to the vendor dashboard),
// the proxy has already switched the mode cookie; refresh once so the
// header, menu and tab bar follow. Renders nothing. Only mounted for
// accounts that can switch.
export function ModeSync({ rendered }: { rendered: "planning" | "business" }) {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    const wanted = modeForPath(pathname);
    if (wanted && wanted !== rendered) router.refresh();
  }, [pathname, rendered, router]);
  return null;
}
