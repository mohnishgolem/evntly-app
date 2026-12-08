"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { pageViewFor, sourceParamsFrom } from "@/lib/page-views";
import { analyticsVisitorId, sendTrack } from "@/lib/track-client";

// Counts visits to a few key pages for the admin funnel. The visitor id is a
// random value kept in this browser (local storage, mirrored to the
// first-party evntly_vid cookie for server-side funnel steps; nothing
// personal); nothing is sent when Do Not Track or Global Privacy Control is on.
export function PageViewTracker() {
  const pathname = usePathname();

  useEffect(() => {
    // Every page keeps the visitor cookie in step (see analyticsVisitorId),
    // so a sign-up that starts on any page is still linked to this browser.
    const id = analyticsVisitorId();
    const view = pageViewFor(pathname);
    if (!view || !id) return;
    // Founding pages also send their own link tags (utm_*, src, ref), so the
    // landing view is credited to the link that brought the visitor even
    // before <SourceCookie> has stored it.
    // Vendor pages send theirs too, so visits from a vendor's Share profile
    // link or QR code (?src=share_*) are told apart, and so do the customer
    // pages (home, Explore, planner), so a visit is credited to the post that
    // brought it (?src=facebook_group&utm_content=c1).
    const params =
      view.kind === "founding" ||
      view.kind === "founding_claim" ||
      view.kind === "vendor_landing" ||
      view.kind === "vendor_builder" ||
      view.kind === "vendor" ||
      view.kind === "home" ||
      view.kind === "explore" ||
      view.kind === "plan"
        ? sourceParamsFrom(window.location.search)
        : undefined;
    sendTrack({ kind: view.kind, vendorId: view.vendorId, visitorId: id, ...(params ? { params } : {}) });
  }, [pathname]);

  return null;
}
