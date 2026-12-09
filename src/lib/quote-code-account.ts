import "server-only";
import { randomBytes } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import type { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordSignupConsents } from "@/lib/signup-consents";
import { recordCustomerAccountStep } from "@/lib/customer-attribution";
import { recordShareAccount } from "@/lib/share-funnel";
import { CUSTOMER_FIRST_NAME_MAX } from "@/lib/quote-schemas";

// Accounts made by the guest quote code (startGuestQuote → signInWithOtp
// with shouldCreateUser). Supabase makes the account when the code is SENT,
// before anyone has proved they own the inbox, and an address can also have
// an unconfirmed account someone else started with a password. So once the
// code (or the email's button) confirms the address:
//  - the password is replaced with a random one (secureQuoteCodeConfirmation),
//    so nobody who set one without the inbox can sign in;
//  - the name is the one typed in the form, replacing anything set before;
//  - "is this a new account?" rests on facts the person can't edit: the
//    email was confirmed just now and public.users says customer.
//    user_metadata (signup_via, signup_recorded) is only a hint, since any
//    signed-in user can rewrite it.
// Used by both ways in: typing the code (verifyGuestQuoteCode) and pressing
// the email's button (/auth/confirm, /auth/callback with flow=quote).

type Client = Awaited<ReturnType<typeof createClient>>;

/** user_metadata.signup_via on accounts the guest quote code made. */
export const QUOTE_CODE_SIGNUP = "quote_code";
/** ?flow= on the quote code email's link (the vendor code uses flow=email). */
export const QUOTE_CODE_FLOW = "quote";
const CONFIRMED_WITHIN_MS = 2 * 60 * 1000;

/** The address was confirmed in the last couple of minutes, i.e. by this sign-in. */
export function confirmedJustNow(user: { email_confirmed_at?: string | null }): boolean {
  const at = user.email_confirmed_at ? Date.parse(user.email_confirmed_at) : NaN;
  return Number.isFinite(at) && Date.now() - at < CONFIRMED_WITHIN_MS;
}

/** The role in public.users (the user's own row is readable under RLS), or null. */
export async function accountRole(supabase: Client, userId: string): Promise<string | null> {
  try {
    const { data } = await supabase.from("users").select("role").eq("id", userId).maybeSingle();
    return (data as { role?: string | null } | null)?.role ?? null;
  } catch {
    return null;
  }
}

/**
 * The quote code just confirmed this address: anything set on the account
 * before then wasn't set by the inbox's owner, a password included. Replace
 * it with a random one (they sign in by code, or reset it). The session this
 * sign-in made is kept. Returns false if it couldn't be done (logged).
 */
export async function secureQuoteCodeConfirmation(userId: string): Promise<boolean> {
  try {
    const admin = createAdminClient();
    if (!admin) {
      console.error("[quote-code] service role key missing; password not reset after confirmation");
      return false;
    }
    const { error } = await admin.auth.admin.updateUserById(userId, { password: randomBytes(32).toString("base64url") });
    if (error) {
      console.error("[quote-code] password reset after confirmation failed:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[quote-code] password reset after confirmation threw:", err);
    return false;
  }
}

/**
 * For a customer account the quote code confirmed just now: sets full_name
 * to the name typed in the form (or clears it when none is known, e.g. the
 * email's button; the form fills it in before sending), replacing anything
 * set before the inbox was proved. An account this flow made is recorded
 * once: consents first, then the account step and share attribution
 * (signup_recorded is set only once the consents are saved).
 */
export async function recordQuoteCodeAccount(
  supabase: Client,
  user: Pick<User, "id" | "email_confirmed_at" | "user_metadata">,
  opts: { next: string | null | undefined; marketing: boolean; firstName?: string; detail: string }
): Promise<{ isNew: boolean; recorded: boolean; role: string | null }> {
  if (!confirmedJustNow(user)) return { isNew: false, recorded: false, role: null };
  const role = await accountRole(supabase, user.id);
  if (role !== "customer") return { isNew: false, recorded: false, role };

  const meta = user.user_metadata ?? {};
  const firstName = opts.firstName?.trim().slice(0, CUSTOMER_FIRST_NAME_MAX) || null;
  const countIt = meta.signup_via === QUOTE_CODE_SIGNUP && !meta.signup_recorded;
  const recorded = countIt ? await recordSignupConsents(user.id, "customer", opts.marketing) : false;
  await supabase.auth.updateUser({ data: { full_name: firstName, ...(recorded ? { signup_recorded: true } : {}) } });
  if (recorded) {
    // The same steps the password sign-up records, with the post or shared
    // profile that brought them.
    await recordShareAccount(user.id, opts.next, "email");
    await recordCustomerAccountStep("customer_account_created", { userId: user.id, next: opts.next, detail: opts.detail });
  }
  // "New" (for the "we've made you a free account" note): this flow made it.
  return { isNew: countIt, recorded, role };
}
