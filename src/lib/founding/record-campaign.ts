import { createAdminClient } from "@/lib/supabase/admin";
import { isCampaignTag } from "@/lib/founding/sources";

/**
 * Records which post or link (utm_content tag) brought a NEW founding
 * application, once: an existing tag is never overwritten. Outreach workers
 * are credited through this tag (see outreach_workers). Tracking only: a
 * failure is logged and never blocks the claim.
 */
export async function recordApplicationCampaign(applicationId: string | null | undefined, campaign: string | null | undefined) {
  if (!applicationId || !isCampaignTag(campaign)) return;
  try {
    await createAdminClient()?.from("beta_applications").update({ campaign }).eq("id", applicationId).is("campaign", null);
  } catch (e) {
    console.error("[founding] could not record campaign:", e instanceof Error ? e.message : e);
  }
}
