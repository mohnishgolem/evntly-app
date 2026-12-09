import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-redirect";
import { isFoundingPath } from "@/lib/founding/sources";
import { isVendorJourneyPath } from "@/lib/vendor-journey/paths";
import { recordFunnelEvent } from "@/lib/funnel-events";
import { recordShareAccount } from "@/lib/share-funnel";
import { recordCustomerAccountStep } from "@/lib/customer-attribution";
import { recordVendorRegistration } from "@/lib/meta-capi";
import { linkCookieDraftToAccount } from "@/lib/vendor-journey/server";
import type { AuthNoticeKey } from "@/lib/auth-notices";
import { recordAuthCompleted } from "@/lib/vendor-journey/claim-funnel";
import { confirmedJustNow, QUOTE_CODE_FLOW, recordQuoteCodeAccount, secureQuoteCodeConfirmation } from "@/lib/quote-code-account";

// Supabase redirects here after a Google/Apple OAuth sign-in, or after a
// password-recovery email link, with a one-time `code` to exchange for a
// session. `role` is only present when the signup form's vendor toggle was
// selected — see signInWithOAuth in lib/actions/auth.ts. `next` is present
// for the password-recovery flow (requestPasswordReset) and the sign-up
// confirmation email (signup), which also sets flow=signup.
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const role = searchParams.get("role");
  const next = searchParams.get("next");
  const flow = searchParams.get("flow");

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      if (flow === "signup" || flow === "email" || flow === QUOTE_CODE_FLOW) await recordAuthCompleted("link");
      else if (next !== "/reset-password") {
        await recordAuthCompleted(async () => {
          const { data } = await supabase.auth.getUser();
          return data.user?.app_metadata?.provider === "apple" ? "apple" : "google";
        });
      }
      // OAuth sign-ins on accounts with an authenticator still need the code.
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
        return NextResponse.redirect(`${origin}/login/mfa?next=${encodeURIComponent(safeNextPath(next))}`);
      }
      // A guest quote code's email link (older template links come here
      // rather than /auth/confirm): the same as typing the code when it
      // confirmed the address just now (password replaced, name and
      // bookkeeping; the form sends the typed name and marketing choice from
      // this browser's draft).
      if (flow === QUOTE_CODE_FLOW) {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user && confirmedJustNow(user)) {
          await secureQuoteCodeConfirmation(user.id);
          const account = await recordQuoteCodeAccount(supabase, user, { next, marketing: false, detail: "link" });
          if (account.role === "customer") await recordCustomerAccountStep("customer_email_confirmed", { userId: user.id, next, detail: "link" });
        }
      }
      // A vendor confirming their email by link (the code path records its own).
      if (flow === "signup") {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user?.user_metadata?.role === "vendor") {
          await recordFunnelEvent("email_confirmed", { detail: "link" });
          // Meta measurement (only with this browser's consent; see lib/meta-capi.ts).
          await recordVendorRegistration(user, `${origin}${safeNextPath(next, "/vendor-signup")}`);
        } else if (user) {
          // A customer: the post tag rides in `next` (see signup), as this
          // link often opens in another browser.
          await recordCustomerAccountStep("customer_email_confirmed", { userId: user.id, next, detail: "link" });
        }
      }
      if (role === "vendor") {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          await supabase.from("users").update({ role: "vendor" }).eq("id", user.id);
          // Google sign-up from the vendor form: count it once, when the
          // account is brand new (a returning vendor also comes through here).
          if (Date.now() - new Date(user.created_at).getTime() < 10 * 60 * 1000) {
            await recordFunnelEvent("account_created", { detail: "google" });
            // A listing started on this browser now belongs to this account
            // (see linkCookieDraftToAccount), so it can be opened anywhere.
            await linkCookieDraftToAccount(user.id);
            // Google has already verified the address, so this sign-up is
            // also a confirmed email. Without this the funnel showed fewer
            // confirmations than there were confirmed accounts.
            if (user.email_confirmed_at) await recordFunnelEvent("email_confirmed", { detail: "google" });
          }
        }
        // Founding-vendor sign-ups go back to their claim page, and the
        // listing journey (a draft or prepared listing) back to the journey.
        const back = !!next && (isFoundingPath(safeNextPath(next)) || isVendorJourneyPath(safeNextPath(next)));
        return NextResponse.redirect(`${origin}${safeNextPath(back ? next : "/vendor-signup")}`);
      }
      // A brand-new customer account (Google/Apple) from a shared vendor
      // profile. OAuth emails arrive verified. Returning customers also come
      // through here, so only accounts made in the last few minutes count.
      if (next && flow !== "signup" && flow !== QUOTE_CODE_FLOW) {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user && user.user_metadata?.role !== "vendor" && Date.now() - new Date(user.created_at).getTime() < 10 * 60 * 1000) {
          await recordShareAccount(user.id, next, user.app_metadata?.provider === "apple" ? "apple" : "google");
        }
      }
      // Every brand-new customer account made with Google/Apple, with the
      // post that brought them. OAuth emails arrive verified, so it's also a
      // confirmed email. (Email sign-ups are recorded by the signup action.)
      if (!flow && next !== "/reset-password") {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        const provider = user?.app_metadata?.provider;
        if (user && (provider === "google" || provider === "apple") && user.user_metadata?.role !== "vendor" && Date.now() - new Date(user.created_at).getTime() < 10 * 60 * 1000) {
          await recordCustomerAccountStep("customer_account_created", { userId: user.id, next, detail: provider });
          if (user.email_confirmed_at) await recordCustomerAccountStep("customer_email_confirmed", { userId: user.id, next, detail: provider });
        }
      }
      if (next) {
        // `next` comes from the URL, so only same-site paths are honoured —
        // see safeNextPath (blocks e.g. next=@evil.com → https://site@evil.com).
        return NextResponse.redirect(`${origin}${safeNextPath(next)}`);
      }
      return NextResponse.redirect(`${origin}/dashboard`);
    }
  }

  // No session. A sign-up confirmation link opened in another browser (no
  // PKCE verifier there) still confirmed the email before landing here, so
  // say that; a reused or expired email link gets a way to ask for a new one.
  const notice: AuthNoticeKey =
    flow === "signup"
      ? "email-confirmed"
      : searchParams.get("error_code") === "otp_expired" || next === "/reset-password"
        ? "link-expired"
        : "signin-failed";
  // Keep where they were headed (e.g. back to a vendor's booking form) so
  // logging in from the notice still lands there.
  const back = next && next !== "/reset-password" ? `&next=${encodeURIComponent(safeNextPath(next))}` : "";
  return NextResponse.redirect(`${origin}/login?notice=${notice}${back}`);
}
