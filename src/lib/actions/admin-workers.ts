"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";

// Outreach workers: people paid to bring vendors onto the founding beta.
// Admins (with MFA) add them by the email of an existing account and switch
// them off. The database re-checks is_admin() on every call.

const PATH = "/admin/workers";
export type AdminWorkerState = { error?: string; success?: string } | null;

async function isAdmin() {
  const { admin, mfa } = await getAdminSession();
  return admin && mfa === "ok";
}

const addSchema = z.object({
  email: z.email("That email doesn't look right.").max(254),
  name: z.string().trim().min(1, "Give the worker a name.").max(60),
  // Vendors who should SUBMIT a listing through their link. Blank = no target.
  target: z.union([z.literal(""), z.coerce.number().int("The target must be a whole number.").min(1, "The target must be at least 1.").max(10000)]),
});

export async function addOutreachWorker(_prev: AdminWorkerState, formData: FormData): Promise<AdminWorkerState> {
  if (!(await isAdmin())) return { error: "Admins only." };
  const parsed = addSchema.safeParse({
    email: formData.get("email")?.toString().trim(),
    name: formData.get("name")?.toString(),
    target: formData.get("target")?.toString().trim() ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_add_outreach_worker", {
    p_email: parsed.data.email,
    p_display_name: parsed.data.name,
    p_target: parsed.data.target === "" ? null : parsed.data.target,
  });
  if (error) {
    // The database's own messages are written for admins (no account, already an admin…).
    return { error: error.code === "P0001" ? error.message : "We couldn't add the worker. Try again." };
  }
  revalidatePath(PATH);
  return { success: `${parsed.data.name} is set up. Send them evntlyapp.com/worker. (Adding them again later changes the name and target and keeps their link.)` };
}

export async function setOutreachWorkerActive(userId: string, active: boolean): Promise<AdminWorkerState> {
  if (!(await isAdmin())) return { error: "Admins only." };
  if (!z.uuid().safeParse(userId).success) return { error: "Unknown worker." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_outreach_worker_active", { p_user_id: userId, p_active: active });
  if (error) return { error: "We couldn't change that. Try again." };
  revalidatePath(PATH);
  return { success: active ? "Switched on." : "Switched off." };
}
