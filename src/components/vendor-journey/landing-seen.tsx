"use client";

import { useEffect } from "react";
import { trackVendorJourney } from "@/lib/track-client";
import type { LandingArm } from "@/lib/vendor-landing-test";

/**
 * Records which version of /become-a-vendor this visitor saw (once per
 * browser session), so each A/B arm's exposures are counted exactly rather
 * than assumed to be half the visits. Bots never run it.
 */
export function LandingSeen({ arm }: { arm: LandingArm }) {
  useEffect(() => {
    trackVendorJourney("landing_seen", arm);
  }, [arm]);
  return null;
}
