"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminSession } from "@/lib/data/user";
import { checkRateLimit, RATE_LIMIT_ERROR } from "@/lib/rate-limit";
import { auditPaymentAction } from "@/lib/payments/server";
import { CODE_PATTERN, normalizeCode } from "@/lib/payments/discounts";

export type DiscountActionState = { error?: string; success?: boolean } | null;

async function requireMoneyAdmin() {
  const { session, admin, mfa } = await getAdminSession();
  return session && admin && mfa === "ok" ? session : null;
}

const dollars = z.coerce.number().finite().min(0).max(100_000);
const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v == null || !Number.isNaN(Date.parse(v)), "Invalid date");

const codeSchema = z
  .object({
    code: z.string().transform(normalizeCode).refine((v) => CODE_PATTERN.test(v), "Codes are 3–24 letters and numbers."),
    kind: z.enum(["fixed", "percent"]),
    value: z.coerce.number().finite().positive(),
    minTotal: dollars.default(0),
    maxRedemptions: z
      .union([z.literal(""), z.coerce.number().int().positive().max(100_000)])
      .optional()
      .transform((v) => (v === "" || v == null ? null : v)),
    firstBookingOnly: z.boolean().default(false),
    startsAt: optionalDate,
    expiresAt: optionalDate,
    note: z.string().trim().max(300).optional().transform((v) => v || null),
  })
  .refine((v) => v.kind !== "percent" || v.value <= 100, { message: "A percentage is at most 100.", path: ["value"] })
  .refine((v) => v.kind !== "fixed" || v.value <= 10_000, { message: "A fixed discount is at most $10,000.", path: ["value"] })
  .refine((v) => !v.startsAt || !v.expiresAt || Date.parse(v.expiresAt) > Date.parse(v.startsAt), {
    message: "The end date must be after the start date.",
    path: ["expiresAt"],
  });

/** Creates a discount code. Amounts are dollars (fixed) or percent; stored as cents / basis points. */
export async function adminCreateDiscountCode(input: z.input<typeof codeSchema>): Promise<DiscountActionState> {
  const session = await requireMoneyAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = codeSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const v = parsed.data;
  const admin = createAdminClient();
  if (!admin) return { error: "Server key missing." };
  const row = {
    code: v.code,
    kind: v.kind,
    amount_cents: v.kind === "fixed" ? Math.round(v.value * 100) : null,
    percent_bps: v.kind === "percent" ? Math.round(v.value * 100) : null,
    min_total_cents: Math.round(v.minTotal * 100),
    max_redemptions: v.maxRedemptions,
    first_booking_only: v.firstBookingOnly,
    starts_at: v.startsAt ? new Date(v.startsAt).toISOString() : null,
    expires_at: v.expiresAt ? new Date(v.expiresAt).toISOString() : null,
    note: v.note,
    created_by: session.user.id,
  };
  const { data, error } = await admin.from("discount_codes").insert(row).select("id").single();
  if (error) return { error: error.code === "23505" ? "That code already exists." : error.message };
  await auditPaymentAction(admin, session.user.id, "discount_code_created", { table: "discount_codes", id: data.id }, null, row);
  revalidatePath("/admin/discounts");
  return { success: true };
}

/** Switches a code on or off. Payments already made keep their discount. */
export async function adminSetDiscountCodeActive(codeId: string, active: boolean): Promise<DiscountActionState> {
  const session = await requireMoneyAdmin();
  if (!session) return { error: "Not authorized." };
  if (!z.string().uuid().safeParse(codeId).success) return { error: "Code not found." };
  const admin = createAdminClient();
  if (!admin) return { error: "Server key missing." };
  const { data, error } = await admin
    .from("discount_codes")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", codeId)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Code not found." };
  await auditPaymentAction(admin, session.user.id, active ? "discount_code_on" : "discount_code_off", { table: "discount_codes", id: codeId }, null, { active });
  revalidatePath("/admin/discounts");
  return { success: true };
}

const referralSettingsSchema = z.object({
  enabled: z.boolean(),
  friendDollars: dollars.max(500),
  rewardDollars: dollars.max(500),
  minTotalDollars: dollars,
});

/** Referral switch and amounts. Rewards already given are unchanged. */
export async function adminSetReferralSettings(input: z.input<typeof referralSettingsSchema>): Promise<DiscountActionState> {
  const session = await requireMoneyAdmin();
  if (!session) return { error: "Not authorized." };
  const parsed = referralSettingsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the amounts." };
  const v = parsed.data;
  const admin = createAdminClient();
  if (!admin) return { error: "Server key missing." };
  const rows = [
    { key: "referrals_enabled", value: v.enabled ? "true" : "false" },
    { key: "referral_friend_cents", value: String(Math.round(v.friendDollars * 100)) },
    { key: "referral_reward_cents", value: String(Math.round(v.rewardDollars * 100)) },
    { key: "referral_min_total_cents", value: String(Math.round(v.minTotalDollars * 100)) },
  ];
  const { error } = await admin.from("app_settings").upsert(rows);
  if (error) return { error: error.message };
  await auditPaymentAction(admin, session.user.id, "referral_settings", { table: "app_settings", id: "referrals" }, null, Object.fromEntries(rows.map((r) => [r.key, r.value])));
  revalidatePath("/admin/discounts");
  revalidatePath("/profile/invite");
  return { success: true };
}

// ── Customer side ────────────────────────────────────────────────────────

/** The signed-in user's referral code (made on first use). */
export async function getMyReferralCode(): Promise<{ code?: string; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Please log in again." };
  if (!(await checkRateLimit("paymentUser", user.id))) return { error: RATE_LIMIT_ERROR };
  const { data, error } = await supabase.rpc("my_customer_referral_code");
  if (error || !data) return { error: "We couldn't make your link. Please try again." };
  return { code: data };
}
