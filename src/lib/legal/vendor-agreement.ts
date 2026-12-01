import "server-only";
import { VENDOR_DOCUMENTS } from "@/lib/legal/versions";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Has this signed-in account accepted the CURRENT version of the Vendor
 * Service Agreement and its fee schedule (append-only consent records,
 * my_legal_status)? Then the Save screen doesn't ask again. A new version
 * means a fresh tick; the database still refuses a listing without it.
 */
export async function vendorAgreementOnFile(supabase: SupabaseClient<Database>): Promise<boolean> {
  const { data, error } = await supabase.rpc("my_legal_status");
  if (error || !Array.isArray(data)) return false;
  const rows = data as { document: string; accepted: boolean }[];
  return VENDOR_DOCUMENTS.every((d) => rows.some((r) => r.document === d && r.accepted === true));
}
