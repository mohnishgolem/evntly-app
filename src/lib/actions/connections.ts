"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SITE_URL } from "@/lib/config";
import { formatEventDate, sendEmail } from "@/lib/email";
import { personDisplayName } from "@/lib/messages";
import { checkRateLimit, RATE_LIMIT_ERROR } from "@/lib/rate-limit";
import { invitePath, isInviteToken, normaliseInviteEmail } from "@/lib/booking-invites";

// Connections: the booking's customer invites people onto it; members can
// leave; the customer can remove them. Every rule (who may invite, expiry,
// one use, the 5-person cap, who may remove) is enforced by the database
// RPCs, which work out the caller from the session. These actions validate
// input, rate-limit, send the optional invite email and refresh the pages.

export type InviteState =
  | { error: string }
  | { url: string; expiresAt: string; emailed: boolean }
  | null;
export type ConnectionActionState = { error?: string; success?: boolean } | null;

// RPC exceptions are written for people; anything else gets a generic line.
function clean(message: string | undefined) {
  const msg = message ?? "";
  return msg && !/permission denied|violates|syntax|function|relation|column/i.test(msg)
    ? msg
    : "Something went wrong. Please try again.";
}

async function signedIn() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

function revalidateBooking(bookingId: string) {
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/profile/co-planners");
  revalidatePath("/messages", "layout");
}

export async function createBookingInvite(bookingId: string, rawEmail?: string): Promise<InviteState> {
  if (typeof bookingId !== "string" || !bookingId || bookingId.length > 100) return { error: "Booking not found." };
  const parsed = normaliseInviteEmail(rawEmail);
  if ("error" in parsed) return { error: parsed.error };

  const { supabase, user } = await signedIn();
  if (!user) return { error: "Please log in again." };
  if (!(await checkRateLimit("bookingInviteUser", user.id))) return { error: RATE_LIMIT_ERROR };
  if (parsed.email && parsed.email === user.email?.toLowerCase()) return { error: "That's your own email address." };
  if (parsed.email && !(await checkRateLimit("bookingInviteEmail", parsed.email))) return { error: RATE_LIMIT_ERROR };

  const { data, error } = await supabase.rpc("create_booking_invite", { p_booking_id: bookingId, p_email: parsed.email });
  const invite = data?.[0];
  if (error || !invite) return { error: clean(error?.message) };

  const path = invitePath(invite.token);
  let emailed = false;
  if (parsed.email) {
    // The RPC only succeeds for the booking's customer, so this read is theirs.
    const { data: booking } = await supabase
      .from("bookings")
      .select("provider_name, event_date")
      .eq("id", bookingId)
      .maybeSingle();
    const inviter = personDisplayName(user.user_metadata?.full_name as string | undefined, user.email, "Someone");
    const vendor = booking?.provider_name ?? "their vendor";
    const to = parsed.email;
    after(() =>
      sendEmail({
        to,
        subject: `${inviter} invited you to plan their event on Evntly`,
        heading: `${inviter} wants you in on their booking with ${vendor}`,
        lines: [
          `You'll be able to see the booking for ${formatEventDate(booking?.event_date)} and message ${vendor} together.`,
          "Log in or create a free account with this email address to join. The link works once and expires in 7 days.",
        ],
        cta: { label: "See the invite", path },
        footer: `You're getting this because ${inviter} invited you on Evntly. If you weren't expecting it, you can ignore this email.`,
      })
    );
    emailed = true;
  }

  revalidatePath(`/bookings/${bookingId}`);
  return { url: `${SITE_URL}${path}`, expiresAt: invite.expires_at, emailed };
}

export async function revokeBookingInvite(bookingId: string, inviteId: string): Promise<ConnectionActionState> {
  if (!/^[0-9a-f-]{36}$/i.test(inviteId)) return { error: "Invite not found." };
  const { supabase, user } = await signedIn();
  if (!user) return { error: "Please log in again." };
  const { error } = await supabase.rpc("revoke_booking_invite", { p_invite_id: inviteId });
  if (error) return { error: clean(error.message) };
  revalidatePath(`/bookings/${bookingId}`);
  return { success: true };
}

/** The customer removes someone. */
export async function removeBookingMember(bookingId: string, userId: string): Promise<ConnectionActionState> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return { error: "That person isn't on this booking." };
  const { supabase, user } = await signedIn();
  if (!user) return { error: "Please log in again." };
  const { error } = await supabase.rpc("remove_booking_member", { p_booking_id: bookingId, p_user_id: userId });
  if (error) return { error: clean(error.message) };
  revalidateBooking(bookingId);
  return { success: true };
}

/** A member leaves. Their access ends straight away, so they go to Connections. */
export async function leaveBooking(bookingId: string): Promise<ConnectionActionState> {
  const { supabase, user } = await signedIn();
  if (!user) return { error: "Please log in again." };
  const { error } = await supabase.rpc("remove_booking_member", { p_booking_id: bookingId, p_user_id: user.id });
  if (error) return { error: clean(error.message) };
  revalidateBooking(bookingId);
  redirect("/profile/co-planners");
}

export async function acceptBookingInvite(token: string): Promise<ConnectionActionState> {
  if (!isInviteToken(token)) return { error: "This invite link isn't valid." };
  const { supabase, user } = await signedIn();
  if (!user) return { error: "Please log in to accept this invite." };
  const { data: bookingId, error } = await supabase.rpc("accept_booking_invite", { p_token: token });
  if (error || !bookingId) return { error: clean(error?.message) };
  revalidateBooking(bookingId);
  redirect(`/bookings/${encodeURIComponent(bookingId)}?joined=1`);
}
