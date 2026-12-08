import { cookies } from "next/headers";
import { recordFunnelEvent } from "@/lib/funnel-events";
import { CUSTOMER_SOURCE_COOKIE, customerTagFromNext, decodeCustomerTag, type CustomerTag } from "@/lib/customer-source";

// Server side of per-post customer attribution (see lib/customer-source.ts).
// Recording must never break the flow it measures.

/** The post tag this browser first arrived with (evntly_cust_src), if any. */
export async function customerTagFromCookie(): Promise<CustomerTag | null> {
  try {
    return decodeCustomerTag((await cookies()).get(CUSTOMER_SOURCE_COOKIE)?.value);
  } catch {
    return null;
  }
}

/**
 * A customer account step, with the post that brought them. Sign-up reads
 * this browser's cookie first; the email confirmation reads the tag carried
 * in its return path first (it may open in another browser, without the
 * cookie), then the cookie. Untagged accounts are recorded too (no source),
 * so the report can show tagged against total.
 */
export async function recordCustomerAccountStep(
  event: "customer_account_created" | "customer_email_confirmed",
  { userId, next, detail }: { userId: string; next: string | null | undefined; detail: string }
): Promise<void> {
  try {
    const fromNext = customerTagFromNext(next);
    const tag = event === "customer_account_created" ? ((await customerTagFromCookie()) ?? fromNext) : (fromNext ?? (await customerTagFromCookie()));
    await recordFunnelEvent(event, { source: tag?.source ?? null, campaign: tag?.campaign ?? null, detail, userId });
  } catch (e) {
    console.error("[customer-attribution]", event, e instanceof Error ? e.message : e);
  }
}
