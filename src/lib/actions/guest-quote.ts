"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { appOrigin } from "@/lib/app-origin";
import { checkRateLimit, clientIp, RATE_LIMIT_ERROR } from "@/lib/rate-limit";
import { quoteDraftSchema, CUSTOMER_FIRST_NAME_MAX } from "@/lib/quote-schemas";
import { EVENT_DATE_ERROR } from "@/lib/event-dates";
import { SAMPLE_LISTING_CONTACT_ERROR } from "@/lib/sample-listings";
import { isShareSource, SHARE_SOURCE_COOKIE } from "@/lib/share-profile";
import { customerTagFromCookie, recordCustomerAccountStep } from "@/lib/customer-attribution";
import { withCustomerTag } from "@/lib/customer-source";
import { recordAuthCompleted } from "@/lib/vendor-journey/claim-funnel";
import type { QuoteRequestDraft } from "@/lib/actions/quotes";
import { QUOTE_CODE_LENGTH } from "@/lib/guest-quote-flow";
import {
  accountRole,
  confirmedJustNow,
  QUOTE_CODE_FLOW,
  QUOTE_CODE_SIGNUP,
  recordQuoteCodeAccount,
  secureQuoteCodeConfirmation,
} from "@/lib/quote-code-account";

// ---------------------------------------------------------------------------
// "Ask first, account after": a guest sends a quote request from a vendor
// page without leaving the form. They give a first name and email and agree
// to the Terms; we email a 6-digit code (Supabase signInWithOtp, which makes
// a customer account on first use and simply signs in an existing one). Once
// the code checks out, the browser is signed in and the form sends the
// request with requestQuote as usual, so the vendor only ever hears about
// requests from verified addresses.
//
// Both actions are public endpoints: everything is validated here, whatever
// the form enforced. Neither puts the name or email in a URL.
// ---------------------------------------------------------------------------

export type GuestQuoteField = "firstName" | "email" | "agreedToTerms" | "code";
export type GuestQuoteState = {
  error?: string;
  fieldErrors?: Partial<Record<GuestQuoteField, string[]>>;
  /** startGuestQuote: a code is on its way (or the address said nothing either way). */
  codeSent?: boolean;
  /** verifyGuestQuoteCode: this browser is now signed in. */
  signedIn?: boolean;
  /** The code made this account (shown as "we've made you a free account"). */
  newAccount?: boolean;
  /** The account has an authenticator app: finish on /login/mfa first. */
  mfa?: boolean;
};

export type GuestContact = { firstName: string; email: string; agreedToTerms: boolean; marketingOptIn?: boolean };

const TERMS_ERROR = "Tick the box to agree to the Terms and continue";
const VENDOR_GONE = "This vendor isn't taking requests right now.";
const CODE_FAILED = "That code didn't work or has expired. Check the newest email from Evntly, or send a new code.";
const vendorIdSchema = z.uuid();
const contactSchema = z.object({
  firstName: z.string().trim().min(1, "Enter your first name").max(CUSTOMER_FIRST_NAME_MAX, "Use a shorter name"),
  email: z.string().trim().pipe(z.email("Enter a valid email address").max(254)),
  agreedToTerms: z.literal(true, { error: TERMS_ERROR }),
  marketingOptIn: z.boolean().optional(),
});
const codeSchema = z.object({
  email: z.string().trim().pipe(z.email("Enter a valid email address").max(254)),
  // Supabase Auth's "Email OTP length" (6); the form uses the same constant.
  code: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .refine((v) => new RegExp(`^\\d{${QUOTE_CODE_LENGTH}}$`).test(v), `Enter the ${QUOTE_CODE_LENGTH}-digit code from the email`),
});

/**
 * Where this request's form lives: the vendor page with the form open
 * (?book=1), carrying a Share profile visit or the post that brought this
 * browser, so a link opened in another browser is still credited.
 */
async function bookPath(vendorId: string): Promise<string> {
  let share: string | null = null;
  try {
    const value = (await cookies()).get(SHARE_SOURCE_COOKIE)?.value;
    if (isShareSource(value)) share = value;
  } catch {
    // No request cookies: no attribution.
  }
  const path = `/vendor/${vendorId}?book=1${share ? `&src=${share}` : ""}`;
  return withCustomerTag(path, await customerTagFromCookie());
}

export async function startGuestQuote(vendorId: string, draft: QuoteRequestDraft, contact: GuestContact): Promise<GuestQuoteState> {
  if (!vendorIdSchema.safeParse(vendorId).success) return { error: VENDOR_GONE };
  const parsedDraft = quoteDraftSchema.safeParse(draft);
  if (!parsedDraft.success) {
    const dateIssue = parsedDraft.error.issues.some((i) => i.path[0] === "eventDate");
    return { error: dateIssue ? EVENT_DATE_ERROR : "Check the quote details and try again." };
  }
  const parsed = contactSchema.safeParse(contact ?? {});
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors as GuestQuoteState["fieldErrors"] };
  // The first name is checked here but only saved after the code (verifyGuestQuoteCode).
  const { email } = parsed.data;

  const [ipOk, emailOk] = await Promise.all([checkRateLimit("guestQuoteIp", await clientIp()), checkRateLimit("guestQuoteEmail", email)]);
  if (!ipOk || !emailOk) return { error: RATE_LIMIT_ERROR };

  const supabase = await createClient();
  // Anyone can read approved listings (service_providers_select_public).
  const { data: listing } = await supabase.from("service_providers").select("is_demo").eq("id", vendorId).maybeSingle();
  if (!listing) return { error: VENDOR_GONE };
  if (listing.is_demo) return { error: SAMPLE_LISTING_CONTACT_ERROR };

  const confirmUrl = new URL("/auth/callback", await appOrigin());
  confirmUrl.searchParams.set("flow", QUOTE_CODE_FLOW);
  confirmUrl.searchParams.set("next", await bookPath(vendorId));

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: confirmUrl.toString(),
      // Only a hint that this flow made the account (it's made now, before
      // the inbox is proved). No name, and no role: Supabase may merge this
      // into an existing unconfirmed account (a vendor's, say), and new
      // accounts are customers by default. The name typed here is set once
      // the code is verified; Terms acceptance is recorded then too, through
      // the service role (the client controls auth metadata).
      data: { signup_via: QUOTE_CODE_SIGNUP },
    },
  });
  // An address the mail server won't take (a typo'd domain): say so, or they
  // wait for an email that never comes. Says nothing about accounts.
  if (error?.code === "email_address_invalid" || error?.code === "email_address_not_authorized") {
    return { fieldErrors: { email: ["We can't send to that address. Check it's typed correctly."] } };
  }
  // Same answer whether or not the address has an account; only rate limits
  // and outages are reported (as requestEmailCode).
  if (error && (error.status === 429 || (error.status ?? 0) >= 500)) {
    return { error: "We couldn't send a code just now. Please wait a minute and try again." };
  }
  return { codeSent: true };
}

export async function verifyGuestQuoteCode(
  vendorId: string,
  email: string,
  code: string,
  opts: { firstName?: string; marketingOptIn?: boolean } = {}
): Promise<GuestQuoteState> {
  if (!vendorIdSchema.safeParse(vendorId).success) return { error: VENDOR_GONE };
  const parsed = codeSchema.safeParse({ email, code });
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors as GuestQuoteState["fieldErrors"] };
  const firstName = typeof opts.firstName === "string" ? opts.firstName.trim().slice(0, CUSTOMER_FIRST_NAME_MAX) : "";
  const marketing = opts.marketingOptIn === true;

  const [ipOk, emailOk] = await Promise.all([
    checkRateLimit("emailCodeVerifyIp", await clientIp()),
    // Per address, this is what stops someone guessing a code, so it doesn't
    // let requests through when the limiter itself fails.
    checkRateLimit("emailCodeVerifyEmail", parsed.data.email, { failClosed: true }),
  ]);
  if (!ipOk || !emailOk) return { error: RATE_LIMIT_ERROR };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "email" });
  if (error || !data.session || !data.user) return { fieldErrors: { code: [CODE_FAILED] } };

  const user = data.user;
  const confirmedNow = confirmedJustNow(user);
  // This code confirmed the address: a password set on the account before
  // then wasn't set by the inbox's owner (see lib/quote-code-account).
  if (confirmedNow) await secureQuoteCodeConfirmation(user.id);
  const next = await bookPath(vendorId);
  // A brand-new account made by this flow: consents, name, sign-up steps
  // (decided from facts the person can't edit; see lib/quote-code-account).
  const account = await recordQuoteCodeAccount(supabase, user, { next, marketing, firstName, detail: "email_code" });
  const role = account.role ?? (await accountRole(supabase, user.id));
  if (!account.isNew && role === "customer") {
    // An existing account without a name gets the one typed (the vendor sees
    // it on the request); a name it already has is kept.
    if (!user.user_metadata?.full_name && firstName) await supabase.auth.updateUser({ data: { full_name: firstName } });
  }
  if (role === "customer" && confirmedNow) {
    await recordCustomerAccountStep("customer_email_confirmed", { userId: user.id, next, detail: "email_code" });
  }
  await recordAuthCompleted("email_code");

  // Accounts with an authenticator app still finish the second step; the
  // form keeps the draft and /login/mfa brings them back to it.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const mfa = aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2";
  return { signedIn: true, newAccount: account.isNew, ...(mfa ? { mfa: true } : {}) };
}

/**
 * The email's button signs a guest in without the form, so the name and the
 * marketing choice they typed come from this browser's saved draft (their
 * own device) when they send. Only fills in what's missing on their own,
 * freshly confirmed customer account: an existing name is kept, and the
 * marketing choice is only applied to an address confirmed in the last
 * half hour.
 */
export async function finishQuoteCodeDetails(details: { firstName?: string; marketingOptIn?: boolean }): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || (await accountRole(supabase, user.id)) !== "customer") return;
  const firstName = typeof details?.firstName === "string" ? details.firstName.trim().slice(0, CUSTOMER_FIRST_NAME_MAX) : "";
  if (firstName && !user.user_metadata?.full_name) await supabase.auth.updateUser({ data: { full_name: firstName } });
  const confirmedAt = user.email_confirmed_at ? Date.parse(user.email_confirmed_at) : NaN;
  if (details?.marketingOptIn === true && Number.isFinite(confirmedAt) && Date.now() - confirmedAt < 30 * 60 * 1000) {
    await supabase.rpc("set_marketing_consent", { p_granted: true, p_context: "settings" });
  }
}
