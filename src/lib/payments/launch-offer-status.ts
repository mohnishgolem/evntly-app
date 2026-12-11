import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { launchOfferPlacesLeft, launchOfferTeaser } from "./launch-offer";

/**
 * The quiet "$50 off … · n of 5 left" line for customers, or null while the
 * offer is switched off, past its end date or full. Reads only the admin
 * switch and the taken count (both service-role only), never who took a
 * place. Per request: the pages that show it are already dynamic, and the
 * count should be current when there are only 5 places.
 * Any error hides the line rather than breaking the page.
 */
export const getLaunchOfferTeaser = cache(async function getLaunchOfferTeaser(): Promise<string | null> {
  try {
    const admin = createAdminClient();
    if (!admin) return null;
    const [{ data: setting, error: settingError }, { data: taken, error: takenError }] = await Promise.all([
      admin.from("app_settings").select("value").eq("key", "launch_offer_enabled").maybeSingle(),
      admin.rpc("launch_offer_taken"),
    ]);
    if (settingError || takenError || typeof taken !== "number") return null;
    return launchOfferTeaser(launchOfferPlacesLeft({ enabled: setting?.value === "true", taken }, new Date()));
  } catch {
    return null;
  }
});
