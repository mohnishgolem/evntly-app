"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { FINISH_PATH, quoteProfileEnabled } from "@/lib/listing-completion";

// Quote profile (20261206090000): quote-priced vendors describe what they
// offer and how they quote instead of adding a priced package. Saved through
// save_quote_profile(), which only lets the owner write. The optional price
// range is the vendor's own and isn't shown publicly.

export type QuoteProfileState = { ok?: boolean; error?: string } | null;

const schema = z
  .object({
    providerId: z.string().min(1).max(64),
    services: z
      .string()
      .max(2000)
      .transform((v) => [...new Set(v.split(/\n|,/).map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 60))].slice(0, 12)),
    needs: z.string().trim().max(300),
    replyHours: z.coerce.number().int().min(1).max(168),
    rangeMin: z.union([z.literal(""), z.coerce.number().int().min(1).max(1_000_000)]),
    rangeMax: z.union([z.literal(""), z.coerce.number().int().min(1).max(1_000_000)]),
  })
  .refine((d) => d.rangeMin === "" || d.rangeMax === "" || d.rangeMin <= d.rangeMax, { message: "The lower price should come first." });

export async function saveQuoteProfile(_: QuoteProfileState, form: FormData): Promise<QuoteProfileState> {
  if (!quoteProfileEnabled()) return { error: "This isn't available yet." };
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  if (d.services.length < 3) return { error: "Add at least 3 things you offer." };
  if (d.needs.length < 10) return { error: "Say what you need to know to send a quote (for example: date, venue, guest numbers)." };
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
    }
  );
  if (error) {
    console.error("[quote-profile] save failed:", error.message);
    return { error: "We couldn't save that. Please try again." };
  }
  revalidatePath(FINISH_PATH);
  return { ok: true };
}
