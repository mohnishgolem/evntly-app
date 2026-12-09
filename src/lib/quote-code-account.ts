import "server-only";
import type { User } from "@supabase/supabase-js";
import type { createClient } from "@/lib/supabase/server";
import { recordSignupConsents } from "@/lib/actions/legal";
import { recordCustomerAccountStep } from "@/lib/customer-attribution";
import { recordShareAccount } from "@/lib/share-funnel";
import { CUSTOMER_FIRST_NAME_MAX } from "@/lib/quote-schemas";

// Accounts made by the guest quote code (startGuestQuote → signInWithOtp
// with shouldCreateUser). Supabase makes the account when the code is SENT,
// before anyone has proved they own the inbox, so:
//  - nothing typed before the proof (like a name) is trusted;
//  - "is this a new account?" rests on facts the person can't edit: the
//    email was confirmed just now, the account was made shortly before
//    that, and public.users says customer. user_metadata (signup_via,
//    signup_recorded) is only a hint, since any signed-in user can rewrite it.
// Used by both ways in: typing the code (verifyGuestQuoteCode) and pressing
// the email's button (/auth/confirm, /auth/callback).

type Client = Awaited<ReturnType<typeof createClient>>;

/** user_metadata.signup_via on accounts the guest quote code made. */
export const QUOTE_CODE_SIGNUP = "quote_code";
const CONFIRMED_WITHIN_MS = 2 * 60 * 1000;
const CREATED_BEFORE_CONFIRM_MS = 60 * 60 * 1000;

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
 * Records a brand-new quote-code customer account once: consents first,
 * then the account step and share attribution. signup_recorded is only set
 * once the consents are saved, so a failure is retried on the next sign-in.
 * Sets full_name to the name typed in the form (or clears it when none was
 * typed), replacing anything set before the inbox was proved.
 */
export async function recordQuoteCodeAccount(
  supabase: Client,
  user: Pick<User, "id" | "created_at" | "email_confirmed_at" | "user_metadata">,
  opts: { next: string | null | undefined; marketing: boolean; firstName?: string; detail: string }
): Promise<{ isNew: boolean; recorded: boolean; role: string | null }> {
  const meta = user.user_metadata ?? {};
  const confirmed = user.email_confirmed_at ? Date.parse(user.email_confirmed_at) : NaN;
  const created = Date.parse(user.created_at);
  const fresh =
    Number.isFinite(confirmed) &&
    Number.isFinite(created) &&
    Date.now() - confirmed < CONFIRMED_WITHIN_MS &&
    confirmed - created < CREATED_BEFORE_CONFIRM_MS;
  if (!fresh || meta.signup_via !== QUOTE_CODE_SIGNUP || meta.signup_recorded) return { isNew: false, recorded: false, role: null };

  const role = await accountRole(supabase, user.id);
  if (role !== "customer") return { isNew: false, recorded: false, role };

  const recorded = await recordSignupConsents(user.id, "customer", opts.marketing);
  const firstName = opts.firstName?.trim().slice(0, CUSTOMER_FIRST_NAME_MAX) || null;
  await supabase.auth.updateUser({ data: { full_name: firstName, ...(recorded ? { signup_recorded: true } : {}) } });
  if (recorded) {
    // The same steps the password sign-up records, with the post or shared
    // profile that brought them.
    await recordShareAccount(user.id, opts.next, "email");
    await recordCustomerAccountStep("customer_account_created", { userId: user.id, next: opts.next, detail: opts.detail });
  }
  return { isNew: true, recorded, role };
}
