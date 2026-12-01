import { z } from "zod";
import { parseDollars } from "@/lib/dollars";

// The quote-details form's rules, outside the server action so they're
// unit-tested (a field absent from the page, like the starting price when
// another option is chosen, must read as empty, not fail).

export const DOLLARS_HINT = "Enter prices in whole dollars, for example 800.";
// "$500", "1,500" and "500.00" all save as whole dollars; anything else gets a
// plain-English message instead of zod's "Invalid input".
const dollars = z.unknown().optional().transform((v, ctx) => {
  const p = parseDollars(v);
  if (p === null || (p !== "" && (p < 1 || p > 1_000_000))) {
    ctx.addIssue({ code: "custom", message: DOLLARS_HINT });
    return z.NEVER;
  }
  return p;
});

export const quoteProfileSchema = z
  .object({
    providerId: z.string().min(1).max(64),
    services: z
      .string()
      .max(2000)
      .transform((v) => [...new Set(v.split(/\n|,/).map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 60))].slice(0, 12)),
    needs: z.string().trim().max(300),
    replyHours: z.coerce.number().int().min(1).max(168),
    rangeMin: dollars,
    rangeMax: dollars,
    display: z.enum(["quote", "from", "range", "packages"]).catch("quote"),
    priceFrom: dollars,
    // Only an explicit tick publishes the range.
    publishRange: z.literal("on").optional(),
  })
  .refine((d) => d.rangeMin === "" || d.rangeMax === "" || d.rangeMin <= d.rangeMax, { message: "The lower price should come first." });

