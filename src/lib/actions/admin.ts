"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAdminSession } from "@/lib/data/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidAbn } from "@/lib/abn";
import { notify } from "@/lib/email";
import { quoteLinksDb } from "@/lib/data/quote-links";

export type ActionState = { error?: string; success?: boolean } | null;

export type VendorStatus = "approved" | "rejected" | "suspended" | "pending_review";
const VENDOR_STATUSES: VendorStatus[] = ["approved", "rejected", "suspended", "pending_review"];

// RLS is the real enforcement boundary for these tables, but every write
// here is also gated in code so a logged-in non-admin gets a clean error
// instead of a raw Postgres rejection if the policies ever change.
// Admin writes additionally require an MFA-verified (aal2) session.
async function requireAdmin() {
  const { session, admin, mfa } = await getAdminSession();
  if (!admin || mfa !== "ok") return null;
  return session;
}

export async function setVendorStatus(
  vendorId: string,
  status: VendorStatus
): Promise<ActionState> {
  if (!(await requireAdmin())) return { error: "Not authorized." };
  if (!VENDOR_STATUSES.includes(status)) return { error: "Invalid status." };
  // The ABN is optional (8 Dec 2026), but one that's there must be valid.
  // The database checks it too (20261219090000).
  if (status === "approved") {
    const { data: v } = (await createAdminClient()?.from("service_providers").select("abn, is_demo").eq("id", vendorId).maybeSingle()) ?? { data: null };
    if (v && !v.is_demo && v.abn && !isValidAbn(v.abn)) return { error: "This listing's ABN isn't valid. Ask the vendor to fix it or remove it before approving." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("service_providers")
    .update({ status })
    .eq("id", vendorId);

  if (error) return { error: error.message };

  // The vendor dashboard promises "we'll email you when it's live".
  if (status === "approved") await emailListingLive(vendorId);

  revalidatePath("/admin", "layout");
  return { success: true };
}

// owner_email isn't readable with the admin's own session (column SELECT is
// revoked), so look it up with the service role.
async function emailListingLive(vendorId: string) {
  const admin = createAdminClient();
  if (!admin) return;
  const { data: v } = await admin
    .from("service_providers")
    .select("name, owner_email, is_demo")
    .eq("id", vendorId)
    .maybeSingle();
  if (!v || v.is_demo) return;
  notify({
    to: v.owner_email,
    category: "bookings",
    subject: `${v.name} is live on Evntly`,
    heading: "Your listing is live",
    lines: [
      `${v.name} has been approved and customers can now find you on Explore and send you quote requests.`,
      "Add portfolio photos and keep your calendar up to date: complete listings get more requests.",
    ],
    cta: { label: "Open your dashboard", path: "/vendor-dashboard" },
  });
}

export async function setFoundingVendor(
  vendorId: string,
  founding: boolean
): Promise<ActionState> {
  if (!(await requireAdmin())) return { error: "Not authorized." };
  if (typeof founding !== "boolean") return { error: "Invalid value." };

  const supabase = await createClient();
  // The badge is capped at the Founding Vendor capacity, like approvals
  // through the beta (admin_decide_founding_application). Sample listings
  // don't count. Admin-only and rare, so a check-then-update is enough here.
  if (founding) {
    const [{ data: places }, { count, error: countError }, { data: current }] = await Promise.all([
      supabase.rpc("founding_vendor_places"),
      supabase
        .from("service_providers")
        .select("id", { count: "exact", head: true })
        .eq("founding_vendor", true)
        .eq("is_demo", false),
      supabase.from("service_providers").select("founding_vendor").eq("id", vendorId).maybeSingle(),
    ]);
    const capacity = places?.[0] ? Number(places[0].capacity) : null;
    if (countError || capacity === null) return { error: "Couldn't check the Founding Vendor places. Try again." };
    if (!current?.founding_vendor && (count ?? 0) >= capacity) {
      return { error: `All ${capacity} Founding Vendor places are taken. Raise the capacity first.` };
    }
  }
  const { data, error } = await supabase
    .from("service_providers")
    .update({ founding_vendor: founding })
    .eq("id", vendorId)
    .select("id");

  if (error) return { error: error.message };
  if (!data?.length) return { error: "Listing not found." };

  // Founding vendors sort first and carry a badge on every public surface.
  revalidatePath("/admin", "layout");
  revalidatePath("/");
  revalidatePath("/explore");
  revalidatePath(`/vendor/${vendorId}`);
  return { success: true };
}

// QUOTE_LINKS=pilot: which listings can send quote links. The pilot list is
// service-role only (vendor_quote_link_pilot), so this writes with the admin
// client after the MFA check, and records who changed it.
export async function setQuoteLinkPilot(vendorId: string, inPilot: boolean): Promise<ActionState> {
  const session = await requireAdmin();
  if (!session) return { error: "Not authorized." };
  if (typeof vendorId !== "string" || !vendorId || typeof inPilot !== "boolean") return { error: "Invalid value." };
  const db = quoteLinksDb();
  if (!db) return { error: "Not configured." };

  if (inPilot) {
    const { data: v } = await db.from("service_providers").select("status, is_demo").eq("id", vendorId).maybeSingle();
    const listing = v as { status: string | null; is_demo: boolean | null } | null;
    if (!listing) return { error: "Listing not found." };
    if (listing.is_demo || listing.status !== "approved") return { error: "Only live, non-sample listings can join the quote link pilot." };
  }
  // The pilot change and its admin_audit_log row commit together, or neither does.
  const { error } = await db.rpc("admin_set_quote_link_pilot", { p_vendor_id: vendorId, p_in_pilot: inPilot, p_admin: session.user.id });
  if (error) {
    console.error("[admin] quote link pilot change failed:", error.message);
    return { error: "Couldn't change the pilot (nothing was changed or logged). Please try again." };
  }
  revalidatePath("/admin/vendors");
  return { success: true };
}

export async function setUserRole(
  userId: string,
  role: "customer" | "vendor" | "admin"
): Promise<ActionState> {
  if (!(await requireAdmin())) return { error: "Not authorized." };

  const supabase = await createClient();
  const { error } = await supabase.from("users").update({ role }).eq("id", userId);

  if (error) return { error: error.message };

  revalidatePath("/admin", "layout");
  return { success: true };
}

export async function updateReportStatus(
  reportId: string,
  status: "reviewed" | "dismissed" | "actioned"
): Promise<ActionState> {
  if (!(await requireAdmin())) return { error: "Not authorized." };

  const supabase = await createClient();
  const { error } = await supabase.from("reports").update({ status }).eq("id", reportId);

  if (error) return { error: error.message };

  revalidatePath("/admin", "layout");
  return { success: true };
}
