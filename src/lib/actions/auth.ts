"use server";

import { recordFunnelEvent } from "@/lib/funnel-events";
import { recordShareAccount } from "@/lib/share-funnel";
import { customerTagFromCookie, recordCustomerAccountStep } from "@/lib/customer-attribution";
import { customerTagFromNext, withCustomerTag } from "@/lib/customer-source";
import { EXISTING_ACCOUNT_MESSAGE } from "@/lib/auth-notices";
import { recordVendorRegistration } from "@/lib/meta-capi";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { claimConsent, claimEmail, claimFirstAutoSave } from "@/lib/vendor-journey/claim-first";
import { createClient } from "@/lib/supabase/server";
import { SITE_URL } from "@/lib/config";
import { appOrigin } from "@/lib/app-origin";
import { confirmedJustNow, QUOTE_CODE_FLOW, recordQuoteCodeAccount, secureQuoteCodeConfirmation } from "@/lib/quote-code-account";
import { safeNextPath } from "@/lib/safe-redirect";
import { parseConfirmLink } from "@/lib/auth-links";
import { checkRateLimit, clientIp, RATE_LIMIT_ERROR } from "@/lib/rate-limit";
import { isFoundingPath } from "@/lib/founding/sources";
import { isVendorJourneyPath } from "@/lib/vendor-journey/paths";
import { CONTINUE_PATH, continuePath, sealHandoff } from "@/lib/vendor-journey/handoff";
import { DRAFT_COOKIE } from "@/lib/vendor-journey/server";
import { adoptHandoff, AFTER_SIGN_IN_PATH, handoffFrom } from "@/lib/vendor-journey/continue";
import { recordSignupConsents } from "@/lib/signup-consents";
import { PLAN_CONTEXT_COOKIE } from "@/lib/planner/context";
import { recordAuthCompleted } from "@/lib/vendor-journey/claim-funnel";
import { linkCookieDraftToAccount } from "@/lib/vendor-journey/server";

const signupSchema = z.object({
  fullName: z.string().min(2, "Enter your name"),
  email: z.email("Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.enum(["customer", "vendor"]),
  agreedToTerms: z
    .string({ error: "You must agree to the Terms & Conditions to create an account" })
    .refine((v) => v === "on", "You must agree to the Terms & Conditions to create an account"),
  // Vendors only (checked below): the Vendor Service Agreement + fee schedule.
  agreedToVendorAgreement: z.string().nullable(),
  // Optional and unticked by default; separate from the Terms.
  marketingOptIn: z.string().nullable(),
});

const WEAK_PASSWORD_MESSAGE =
  "That password has shown up in a data breach, so it isn't safe to use. Try a longer one, like three random words.";

export type AuthFormState = {
  error?: string;
  fieldErrors?: Record<string, string[]>;
  needsEmailConfirmation?: boolean;
  /** Set with needsEmailConfirmation: where the code form posts back to. */
  email?: string;
  next?: string;
  /** Code form: a fresh code was sent. */
  resent?: boolean;
  success?: boolean;
} | null;

export async function signup(
  _prevState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const parsed = signupSchema.safeParse({
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    password: formData.get("password"),
    role: formData.get("role") ?? "customer",
    agreedToTerms: formData.get("agreedToTerms") ?? undefined,
    agreedToVendorAgreement: formData.get("agreedToVendorAgreement"),
    marketingOptIn: formData.get("marketingOptIn"),
  });

  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const { fullName, email, password, role } = parsed.data;
  if (role === "vendor" && parsed.data.agreedToVendorAgreement !== "on") {
    return { fieldErrors: { agreedToVendorAgreement: ["You must agree to the Vendor Service Agreement to list a business"] } };
  }
  const marketing = parsed.data.marketingOptIn === "on";
  // Customers go back to where they started (the vendor they wanted a quote
  // from, or /dashboard to claim a plan from /plan); vendors set up a listing.
  // Founding-vendor sign-ups return to their claim page instead.
  const requested = safeNextPath(formData.get("next")?.toString(), "/");
  const next = role === "vendor" ? (isFoundingPath(requested) || isVendorJourneyPath(requested) ? requested : "/vendor-signup") : requested;
  if (!(await checkRateLimit("signupIp", await clientIp()))) {
    return { error: RATE_LIMIT_ERROR };
  }
  const supabase = await createClient();
  // The confirmation link goes through /auth/callback, which exchanges its
  // one-time code for a session — linking to the bare site left people
  // confirmed but signed out, with no message.
  const confirmUrl = new URL("/auth/callback", await appOrigin());
  confirmUrl.searchParams.set("flow", "signup");
  // Customers: the post that brought them rides along in the return path, so
  // a confirmation opened in another browser is still credited to it.
  const customerTag = role === "customer" ? ((await customerTagFromCookie()) ?? customerTagFromNext(next)) : null;
  confirmUrl.searchParams.set("next", withCustomerTag(next, customerTag));

  // full_name lives in Supabase Auth's user_metadata — the existing `users`
  // table (inherited from the prior schema) has no name column of its own.
  // The public.users row itself is created by the on_auth_user_created DB
  // trigger (security definer), so it works even before email confirmation.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    // Acceptance isn't sent in auth metadata (the client controls that);
    // it's recorded below through the service role, after validation.
    options: {
      data: { full_name: fullName, role },
      emailRedirectTo: confirmUrl.toString(),
    },
  });

  if (error) {
    if (role === "vendor") await recordFunnelEvent("signup_error", { detail: error.code ?? "unknown" });
    // Supabase rejects passwords found in known data breaches (leaked
    // password protection). Show it on the password field, in plain words.
    if (error.code === "weak_password") {
      return { fieldErrors: { password: [WEAK_PASSWORD_MESSAGE] } };
    }
    return { error: error.message };
  }

  // Supabase answers an already-registered email with a user but no
  // identities, and sends no email. Without saying so here, people wait for a
  // code that never arrives (seen in production QA on 17 Nov 2026, with an
  // account first made through Google). Point them at logging in instead.
  if (data.user && (data.user.identities?.length ?? 0) === 0) {
    if (role === "vendor") await recordFunnelEvent("signup_error", { detail: "existing_account" });
    return { fieldErrors: { email: [EXISTING_ACCOUNT_MESSAGE] } };
  }

  if (data.user) await recordSignupConsents(data.user.id, role, marketing);
  if (role === "vendor" && data.user) {
    await recordFunnelEvent("account_created", { detail: "email" });
    // A listing started on this browser (/become-a-vendor) now belongs to
    // this account, so it's still there when they confirm their email in
    // another browser (Mail, Safari, Gmail) and log in there.
    await linkCookieDraftToAccount(data.user.id);
  }
  // A customer signing up to request a quote from a shared vendor profile.
  if (role === "customer" && data.user) await recordShareAccount(data.user.id, next, "email");
  // Every new customer account, with the post that brought them (if any).
  if (role === "customer" && data.user) await recordCustomerAccountStep("customer_account_created", { userId: data.user.id, next, detail: "email" });

  // When email confirmation is required, signUp succeeds but returns no
  // session — redirecting to a protected page would just bounce the user
  // to /login with no explanation. Tell them to check their inbox instead.
  if (!data.session) {
    return { needsEmailConfirmation: true, email, next };
  }

  redirect(next);
}

// ---------------------------------------------------------------------------
// Sign-up confirmation by code
//
// The confirmation email carries a one-time code as well as the link. Typing
// the code here confirms the email *in this browser*, so a vendor who signed
// up inside Instagram's or Facebook's built-in browser stays signed in there.
// (The link opens in Mail/Safari instead, without this browser's session, and
// lands on the log-in page.) The code only works for the email it was sent
// to, expires (Supabase Auth's OTP expiry), and is rate-limited per visitor
// and per email on top of Supabase's own limits.
// ---------------------------------------------------------------------------

const codeSchema = z.object({
  email: z.email("Enter the email you signed up with"),
  // Supabase sends 6 digits by default (configurable up to 10).
  code: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ""))
    .refine((v) => /^\d{6,10}$/.test(v), "Enter the code from the email (numbers only)"),
});

// Supabase Auth answers a wrong code and an expired one the same way
// ("Token has expired or is invalid"), so one message covers both. The link
// and the code in the email share one token: once the link has been opened
// (by the person, or by an email security scanner), the code stops working
// although the email is already confirmed, so say that too.
const CODE_FAILED =
  "That code didn't work or has expired. If you already tapped the link in the email, your email is confirmed: log in instead. Otherwise check the newest email, or send a new code below.";

/** The email was confirmed in the last 10 minutes (by this link or code, not long ago). */
function justConfirmed(user: { email_confirmed_at?: string | null }): boolean {
  const at = user.email_confirmed_at ? Date.parse(user.email_confirmed_at) : NaN;
  return Number.isFinite(at) && Date.now() - at < 10 * 60 * 1000;
}

/** Where a newly confirmed account goes: their founding claim page, the listing set-up, or `next`. */
function afterConfirmPath(rawNext: string | undefined, role: unknown): string {
  const requested = safeNextPath(rawNext, "/");
  if (role === "vendor") return isFoundingPath(requested) || isVendorJourneyPath(requested) ? requested : "/vendor-signup";
  return requested;
}

export async function verifySignupCode(_prevState: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const rawEmail = formData.get("email")?.toString() ?? "";
  const next = formData.get("next")?.toString() || undefined;
  const keep = { needsEmailConfirmation: true, email: rawEmail, next } as const;

  const parsed = codeSchema.safeParse({ email: rawEmail, code: formData.get("code")?.toString() ?? "" });
  if (!parsed.success) return { ...keep, fieldErrors: parsed.error.flatten().fieldErrors };
  const { email, code } = parsed.data;

  const [ipOk, emailOk] = await Promise.all([
    checkRateLimit("signupCodeIp", await clientIp()),
    checkRateLimit("signupCodeEmail", email),
  ]);
  if (!ipOk || !emailOk) return { ...keep, error: RATE_LIMIT_ERROR };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
  if (error || !data.session) {
    return { ...keep, fieldErrors: { code: [CODE_FAILED] } };
  }

  const role = data.user?.user_metadata?.role;
  const destination = afterConfirmPath(next, role);
  await recordAuthCompleted("code");
  if (role === "vendor") {
    await recordFunnelEvent("email_confirmed", { detail: "code" });
    // Meta measurement (only with this browser's consent; see lib/meta-capi.ts).
    if (data.user) await recordVendorRegistration(data.user, new URL(destination, SITE_URL).toString());
  } else if (data.user) {
    await recordCustomerAccountStep("customer_email_confirmed", { userId: data.user.id, next, detail: "code" });
  }
  redirect(destination);
}

/** Sends a fresh sign-up code (and link). Rate limited per IP and email. */
async function sendSignupCode(email: string, next: string | undefined): Promise<{ error?: string }> {
  const [ipOk, emailOk] = await Promise.all([
    checkRateLimit("signupResendIp", await clientIp()),
    checkRateLimit("signupResendEmail", email),
  ]);
  if (!ipOk || !emailOk) return { error: RATE_LIMIT_ERROR };

  const supabase = await createClient();
  const confirmUrl = new URL("/auth/callback", await appOrigin());
  confirmUrl.searchParams.set("flow", "signup");
  confirmUrl.searchParams.set("next", safeNextPath(next, "/"));
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: confirmUrl.toString() },
  });
  // Don't reveal whether the address has an account: only rate limits and
  // outages are reported, every other answer looks like a send.
  if (error && (error.status === 429 || (error.status ?? 0) >= 500)) {
    return { error: "We couldn't send a new code just now. Please wait a minute and try again." };
  }
  return {};
}

export async function resendSignupCode(_prevState: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const rawEmail = formData.get("email")?.toString() ?? "";
  const next = formData.get("next")?.toString() || undefined;
  const keep = { needsEmailConfirmation: true, email: rawEmail, next } as const;

  const parsed = z.email().safeParse(rawEmail);
  if (!parsed.success) return { ...keep, error: "Enter the email you signed up with." };

  const sent = await sendSignupCode(parsed.data, next);
  return sent.error ? { ...keep, error: sent.error } : { ...keep, resent: true };
}

const loginSchema = z.object({
  email: z.email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
});

export async function login(
  _prevState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const [ipOk, emailOk] = await Promise.all([
    checkRateLimit("loginIp", await clientIp()),
    checkRateLimit("loginEmail", parsed.data.email),
  ]);
  if (!ipOk || !emailOk) return { error: RATE_LIMIT_ERROR };

  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword(parsed.data);

  // A listing started on this browser before logging in joins this account.
  if (!error && signedIn?.user) await linkCookieDraftToAccount(signedIn.user.id);

  if (error) {
    // Right password, email never confirmed (e.g. they closed the code
    // screen): send a fresh code and show the code form, instead of
    // "Incorrect email or password", which left them stuck (17 Nov). Supabase
    // only returns this after the password matched, so it reveals nothing.
    if (error.code === "email_not_confirmed") {
      const next = formData.get("next")?.toString() || undefined;
      const sent = await sendSignupCode(parsed.data.email, next);
      return { needsEmailConfirmation: true, email: parsed.data.email, next, resent: !sent.error, error: sent.error };
    }
    return { error: "Incorrect email or password." };
  }
  await recordAuthCompleted("password");

  const next = safeNextPath(formData.get("next")?.toString());

  // Accounts with an authenticator app enrolled must finish a second step
  // before the session is upgraded to aal2 (required for admin actions).
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    redirect(`/login/mfa?next=${encodeURIComponent(next)}`);
  }

  redirect(next);
}

// role is only forced on brand-new sign-ups (from the signup form's
// customer/vendor toggle) — the login form omits it so a returning vendor's
// role is never stomped back to "customer" by the callback route.
export async function signInWithOAuth(
  provider: "google" | "apple",
  role?: "customer" | "vendor",
  next?: string
) {
  const supabase = await createClient();
  const origin = await appOrigin();
  const callback = new URL(`${origin}/auth/callback`);
  if (role) callback.searchParams.set("role", role);
  // Vendors land on /vendor-signup unless they came from the founding-vendor
  // claim page (the callback sets their role first either way).
  if (next && (role !== "vendor" || isFoundingPath(safeNextPath(next)) || isVendorJourneyPath(safeNextPath(next)))) {
    callback.searchParams.set("next", safeNextPath(next));
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: callback.toString() },
  });

  if (error || !data.url) {
    redirect(`/login?error=${encodeURIComponent(error?.message ?? "Could not start sign-in.")}`);
  }
  redirect(data.url);
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // The planner's "browsing for this event" marker belongs to the account
  // that set it; the next person on this device starts clean.
  (await cookies()).delete(PLAN_CONTEXT_COOKIE);
  redirect("/");
}

const forgotPasswordSchema = z.object({
  email: z.email("Enter a valid email"),
});

export async function requestPasswordReset(
  _prevState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  // Silently drop over-limit requests: same "success" response either way,
  // so the form can't be used to spam someone's inbox or probe accounts.
  const [ipOk, emailOk] = await Promise.all([
    checkRateLimit("passwordResetIp", await clientIp()),
    checkRateLimit("passwordResetEmail", parsed.data.email),
  ]);
  if (!ipOk || !emailOk) return { success: true };

  const supabase = await createClient();
  const origin = await appOrigin();

  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${origin}/auth/callback?next=/reset-password`,
  });

  // Always report success regardless of whether the email has an account —
  // don't let this form be used to check which emails are registered.
  return { success: true };
}

const updatePasswordSchema = z.object({
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export async function updatePassword(
  _prevState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const parsed = updatePasswordSchema.safeParse({ password: formData.get("password") });
  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: "Your reset link has expired. Request a new one." };
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    return { error: error.message };
  }

  redirect("/dashboard");
}

// ---------------------------------------------------------------------------
// Email links (sign-up confirmation, password reset) — /auth/confirm
// ---------------------------------------------------------------------------

/**
 * The person pressed Continue on /auth/confirm: only now is the one-time
 * token used (see lib/auth-links.ts for why it isn't used on page load).
 * verifyOtp with the token hash signs them in on this browser, whichever
 * device asked for the email.
 */
/**
 * Uses the one-time token from an email link and returns where the person
 * goes next. The /auth/confirm "Continue" button posts to a route handler
 * (app/auth/confirm/continue) that redirects with a full page load, so the
 * destination renders signed in and the proxy's ?book=1 handling runs (an
 * in-app redirect left the quote form closed; PR #82 QA on real Postgres).
 */
export async function confirmEmailLinkDestination(formData: FormData): Promise<string> {
  const link = parseConfirmLink({
    token_hash: formData.get("token_hash")?.toString(),
    type: formData.get("type")?.toString(),
    next: formData.get("next")?.toString() || undefined,
    flow: formData.get("flow")?.toString() || undefined,
  });
  if (!link) return "/login?notice=signin-failed";

  if (!(await checkRateLimit("emailLinkIp", await clientIp()))) return "/login?notice=signin-failed";

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
  const recovery = link.type === "recovery";
  const back = !recovery && link.next ? `&next=${encodeURIComponent(link.next)}` : "";

  if (error || !data.user) return `/login?notice=${recovery ? "link-expired" : "signup-link-used"}${back}`;
  if (recovery) return "/reset-password";

  const role = data.user.user_metadata?.role;
  const destination = afterConfirmPath(link.next ?? undefined, role);
  // The guest quote code's email has this button too: the same as typing
  // the code (password replaced, name and bookkeeping; the form sends the
  // typed name and marketing choice from this browser's draft).
  if (link.flow === QUOTE_CODE_FLOW && confirmedJustNow(data.user)) {
    await secureQuoteCodeConfirmation(data.user.id);
    await recordQuoteCodeAccount(supabase, data.user, { next: link.next, marketing: false, detail: "link" });
  }
  await recordAuthCompleted("link");
  if (role === "vendor") {
    await recordFunnelEvent("email_confirmed", { detail: "link" });
    // Meta measurement (only with this browser's consent; see lib/meta-capi.ts).
    await recordVendorRegistration(data.user, new URL(destination, SITE_URL).toString());
  } else if (justConfirmed(data.user)) {
    // Only a fresh confirmation (an "email" link can also sign in a
    // returning customer, which isn't a new confirmed account).
    await recordCustomerAccountStep("customer_email_confirmed", { userId: data.user.id, next: link.next, detail: "link" });
  }
  return destination;
}

/** The same, as a form action (kept for callers that use it directly). */
export async function confirmEmailLink(formData: FormData): Promise<void> {
  redirect(await confirmEmailLinkDestination(formData));
}

// ---------------------------------------------------------------------------
// Passwordless sign-in by emailed code (vendor listing journey)
//
// One screen for new and returning vendors: email → 6-digit code. Supabase
// creates the account on first use and simply signs in an existing one, so
// someone who already has an account (password or Google) never gets a
// second one; they land in their pending draft or existing listing. The
// email also holds a link: on another device it signs them in there and the
// sealed handoff in `next` brings this browser's draft with it (see
// lib/vendor-journey/handoff.ts). Off unless PASSWORDLESS_VENDOR_SIGNIN=on.
// ---------------------------------------------------------------------------

export type EmailCodeState = {
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  /** Set once a code has been sent: the form switches to the code field. */
  codeSent?: boolean;
  email?: string;
  next?: string;
  resent?: boolean;
} | null;

const emailCodeRequestSchema = z.object({
  email: z.email("Enter a valid email address").max(254),
  agreedToTerms: z.literal("on", { error: "Tick the box to agree to the Terms and continue" }),
});

const EMAIL_CODE_FAILED = "That code didn't work or has expired. Check the newest email from Evntly, or send a new code.";

/** Where a journey sign-in goes next: a journey path, with this browser's draft sealed in for other devices. */
async function journeyNext(raw: FormDataEntryValue | null, email: string): Promise<string> {
  const requested = safeNextPath(raw?.toString(), CONTINUE_PATH);
  if (requested !== CONTINUE_PATH && isVendorJourneyPath(requested) && !requested.startsWith(`${CONTINUE_PATH}?`)) return requested;
  const token = (await cookies()).get(DRAFT_COOKIE)?.value;
  return continuePath(token ? sealHandoff({ token, email }) : null);
}

export async function requestEmailCode(_prevState: EmailCodeState, formData: FormData): Promise<EmailCodeState> {
  const resend = formData.get("resend") === "1";
  // Claim-first resend: the address lives in an httpOnly cookie, never in the page.
  const claimAddress = formData.get("fromClaim") === "1" ? await claimEmail() : null;
  const parsed = emailCodeRequestSchema.safeParse({
    email: claimAddress ?? formData.get("email")?.toString().trim(),
    // A resend comes from the code screen, after the Terms were agreed.
    agreedToTerms: resend ? "on" : (formData.get("agreedToTerms") ?? undefined),
  });
  if (!parsed.success) return { fieldErrors: parsed.error.flatten().fieldErrors };
  const email = parsed.data.email;
  const shown = claimAddress ? "" : email; // a claim's address never goes back to the page

  const [ipOk, emailOk] = await Promise.all([checkRateLimit("emailCodeIp", await clientIp()), checkRateLimit("emailCodeEmail", email)]);
  if (!ipOk || !emailOk) return resend ? { codeSent: true, email: shown, error: RATE_LIMIT_ERROR } : { error: RATE_LIMIT_ERROR };

  const next = await journeyNext(formData.get("next"), email);
  const confirmUrl = new URL("/auth/callback", await appOrigin());
  confirmUrl.searchParams.set("flow", "email");
  confirmUrl.searchParams.set("next", next);

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: confirmUrl.toString(),
      // Only used when this creates the account.
      data: { role: "vendor" },
    },
  });
  // An address the mail server won't take (a typo'd domain): say so, or the
  // vendor waits for an email that never comes. Says nothing about accounts.
  if (error?.code === "email_address_invalid" || error?.code === "email_address_not_authorized") {
    await recordFunnelEvent("signup_error", { detail: error.code });
    return { fieldErrors: { email: ["We can't send to that address. Check it's typed correctly."] } };
  }
  // Same answer whether or not the address has an account; only rate limits
  // and outages are reported.
  if (error && (error.status === 429 || (error.status ?? 0) >= 500)) {
    await recordFunnelEvent("signup_error", { detail: error.code ?? "otp_send_failed" });
    return { ...(resend ? { codeSent: true, email: shown, next } : {}), error: "We couldn't send a code just now. Please wait a minute and try again." };
  }
  if (!resend) await recordFunnelEvent("signup_attempt", { detail: "email_code" });
  return { codeSent: true, email: shown, next, resent: resend };
}

export async function verifyEmailCode(_prevState: EmailCodeState, formData: FormData): Promise<EmailCodeState> {
  const fromClaim = formData.get("fromClaim") === "1";
  const rawEmail = (fromClaim ? await claimEmail() : null) ?? formData.get("email")?.toString().trim() ?? "";
  const rawNext = formData.get("next")?.toString();
  // Never echo a claim's address back to the page (it only shows "the email you gave us").
  const keep = { codeSent: true, email: fromClaim ? "" : rawEmail, next: rawNext } as const;

  const parsed = codeSchema.safeParse({ email: rawEmail, code: formData.get("code")?.toString() ?? "" });
  if (!parsed.success) return { ...keep, fieldErrors: parsed.error.flatten().fieldErrors };
  const { email, code } = parsed.data;

  const [ipOk, emailOk] = await Promise.all([
    checkRateLimit("emailCodeVerifyIp", await clientIp()),
    checkRateLimit("emailCodeVerifyEmail", email),
  ]);
  if (!ipOk || !emailOk) return { ...keep, error: RATE_LIMIT_ERROR };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
  if (error || !data.session || !data.user) {
    if (fromClaim) await recordFunnelEvent("code_failed", { detail: "wrong_or_expired" });
    return { ...keep, fieldErrors: { code: [EMAIL_CODE_FAILED] } };
  }

  const user = data.user;
  const destination = safeNextPath(rawNext, CONTINUE_PATH);
  const next = isVendorJourneyPath(destination) ? destination : CONTINUE_PATH;
  // A brand-new account (made by this code): its Terms acceptance (ticked on
  // the email screen) and the sign-up steps. Returning accounts skip this.
  // (This code just confirmed the email, and the account wasn't made by the
  // password form, which records its own steps and sets full_name.)
  const confirmedNow = !!user.email_confirmed_at && Date.now() - new Date(user.email_confirmed_at).getTime() < 2 * 60 * 1000;
  const isNew = confirmedNow && !user.user_metadata?.full_name && !user.user_metadata?.signup_recorded;
  if (isNew) {
    const claimMarketing = fromClaim ? (await claimConsent())?.marketing === true : false;
    await recordSignupConsents(user.id, "vendor", formData.get("marketingOptIn") === "on" || claimMarketing);
    await supabase.auth.updateUser({ data: { signup_recorded: true } });
    await recordFunnelEvent("account_created", { detail: "email_code" });
    await recordFunnelEvent("email_confirmed", { detail: "email_code" });
    await recordVendorRegistration(user, new URL(next, SITE_URL).toString());
  }
  await recordAuthCompleted("email_code");

  // Accounts with an authenticator app still finish the second step.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") redirect(`/login/mfa?next=${encodeURIComponent(next)}`);
  // The continue step runs here (a server action can't hand over to a route
  // handler): bring a draft sealed for this email, then the save page.
  if (next === CONTINUE_PATH || next.startsWith(`${CONTINUE_PATH}?`)) {
    await adoptHandoff(handoffFrom(next), user);
    // Claim-first: the listing saves itself on the browser that ticked the agreements.
    const saved = await claimFirstAutoSave();
    redirect(saved ?? AFTER_SIGN_IN_PATH);
  }
  redirect(next);
}
