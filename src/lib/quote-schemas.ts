import { z } from "zod";
import { EVENT_DATE_ERROR, isBookableEventDate } from "@/lib/event-dates";

// Validation for quotes, shared by the quote actions (lib/actions/quotes.ts)
// and quote links (lib/actions/quote-links.ts). Server actions are public
// HTTP endpoints: validate everything the browser sends, whatever the form
// enforced.

/** A customer's quote request (event basics). */
export const quoteDraftSchema = z.object({
  eventDate: z.iso.date().refine((d) => isBookableEventDate(d), EVENT_DATE_ERROR),
  eventType: z.string().trim().min(1).max(80),
  location: z.string().trim().min(1).max(200),
  estimatedGuests: z.number().min(1).max(100000).transform(Math.round),
  estimatedHours: z.number().min(0).max(240).optional(),
  budgetRange: z.string().trim().min(1).max(80),
  details: z.string().max(5000).optional(),
});

// The vendor's priced, itemised quote. Amounts arrive in dollars; travel and
// deposit are stored in cents and can't exceed the total (also a DB check).
export const quoteReplySchema = z
  .object({
    amount: z.number().positive("Enter a valid quote amount.").max(1_000_000),
    coverageHours: z.number().min(0.5).max(72).nullable(),
    travelFee: z.number().min(0).max(1_000_000).nullable(),
    inclusions: z.array(z.string().trim().min(1).max(120)).max(20),
    deliveryDays: z.number().int().min(0).max(365).nullable(),
    deposit: z.number().min(0).max(1_000_000).nullable(),
    cancellationTerms: z.string().trim().max(2000),
    description: z.string().trim().max(2000),
  })
  .refine((d) => d.travelFee == null || d.travelFee <= d.amount, "Travel is part of the total, so it can't be more than it.")
  .refine((d) => d.deposit == null || d.deposit <= d.amount, "The deposit can't be more than the total.");

export type QuoteReply = z.input<typeof quoteReplySchema>;

/** The vendor's note to the customer (same limit as respondToQuote). */
export const VENDOR_NOTE_MAX = 5000;
export const CUSTOMER_FIRST_NAME_MAX = 40;

/**
 * A quote link: the same event basics and quote as a normal request, plus an
 * optional customer first name (display only). No customer email or phone.
 */
export const quoteLinkSchema = z.object({
  event: quoteDraftSchema
    .pick({ eventDate: true, eventType: true, location: true, estimatedGuests: true, estimatedHours: true })
    .extend({
      // A suburb, never a street address: the link can be forwarded.
      location: z
        .string()
        .trim()
        .min(1, "Add the suburb.")
        .max(200)
        .refine((s) => !/^\d/.test(s), "Just the suburb, not a street address."),
    }),
  reply: quoteReplySchema,
  note: z.string().max(VENDOR_NOTE_MAX, "That note is too long."),
  customerFirstName: z.string().trim().max(CUSTOMER_FIRST_NAME_MAX, "Keep the first name under 40 characters.").optional(),
});

export type QuoteLinkInput = z.input<typeof quoteLinkSchema>;
