import "server-only";
import { cookies } from "next/headers";
import { MODE_COOKIE, canSwitchMode, parseMode, type AccountMode } from "@/lib/account-mode";
import { navRole, type NavRole } from "@/lib/nav";

/** The current mode cookie (presentation only; see lib/account-mode.ts). */
export async function currentMode(): Promise<AccountMode | null> {
  return parseMode((await cookies()).get(MODE_COOKIE)?.value);
}

type SessionLike = { profile?: { role?: string | null } | null } | null | undefined;

/** Navigation role for this request, taking the business/planning mode into account. */
export async function sessionNavRole(session: SessionLike): Promise<NavRole> {
  const role = session?.profile?.role;
  return navRole(role, !!session, canSwitchMode(role) ? await currentMode() : null);
}
