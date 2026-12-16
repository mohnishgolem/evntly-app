"use client";

import { usePathname } from "next/navigation";

/**
 * Hides its children on the vendor sign-up pages (/become-a-vendor/…), where
 * a "List your business" button would only point at the page you're on.
 */
export function HideOnVendorJourney({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/become-a-vendor" || pathname.startsWith("/become-a-vendor/")) return null;
  return children;
}
