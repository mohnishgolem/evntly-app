"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { FINISH_PATH, quoteProfileEnabled } from "@/lib/listing-completion";
import { quoteProfileSchema } from "@/lib/quote-profile-schema";

// Quote profile (20261206090000): quote-priced vendors describe what they
// offer and how they quote instead of adding a priced package. Saved through
// save_quote_profile(), which only lets the owner write. The optional price
// range is the vendor's own and isn't shown publicly.

export type QuoteProfileState = { ok?: boolean; error?: string } | null;

export async function saveQuoteProfile(_: QuoteProfileState, form: FormData): Promise<QuoteProfileState> {
  if (!quoteProfileEnabled()) return { error: "This isn't available yet." };
  const parsed = quoteProfileSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  if (d.services.length < 3) return { error: "Add at least 3 things you offer." };
  if (d.needs.length < 10) return { error: "Say what you need to know to send a quote (for example: date, venue, guest numbers)." };
  if (d.display === "from" && d.priceFrom === "") return { error: "Add your starting price, or choose another option." };
  if (d.display === "range" && (d.rangeMin === "" || d.rangeMax === "" || d.publishRange !== "on")) {
    return { error: "To show a range, add both figures and tick \"Show this range on my listing\"." };
  }
  const supabase = await createClient();
  const { error } = await (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>)(
    "save_quote_profile",
    {
      p_provider_id: d.providerId,
      p_services: d.services,
      p_needs: d.needs,
      p_reply_hours: d.replyHours,
      p_range_min: d.rangeMin === "" ? null : d.rangeMin,
      p_range_max: d.rangeMax === "" ? null : d.rangeMax,
      p_display: d.display,
      p_price_from: d.display === "from" && d.priceFrom !== "" ? d.priceFrom : null,
      p_publish_range: d.display === "range" && d.publishRange === "on",
    }
  );
  if (error) {
    console.error("[quote-profile] save failed:", error.message);
    return { error: "We couldn't save that. Please try again." };
  }
  revalidatePath(FINISH_PATH);
  return { ok: true };
}
