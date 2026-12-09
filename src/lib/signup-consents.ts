import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// Kept out of lib/actions/legal.ts ("use server"): every export there is a
// public endpoint, and this one takes a user id and writes through the
// service role. Only server code (sign-up, the quote code) may call it.

/**
 * Called by signup after it has validated the required checkboxes. Uses the
 * service role so acceptance is never taken from client-supplied metadata.
 * Never throws: if it fails, the person is asked to accept on first sign-in.
 */
/** Returns true once the consents are recorded (callers may mark the account as counted only then). */
export async function recordSignupConsents(userId: string, role: "customer" | "vendor", marketing: boolean): Promise<boolean> {
  try {
    const admin = createAdminClient();
    if (!admin) {
      console.error("[legal] service role key missing; signup consent not recorded (user will be prompted)");
      return false;
    }
    const { error } = await admin.rpc("record_signup_consents", {
      p_user_id: userId,
      p_role: role,
      p_marketing: marketing,
    });
    if (error) {
      console.error("[legal] record_signup_consents failed:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[legal] record_signup_consents threw:", err);
    return false;
  }
}
