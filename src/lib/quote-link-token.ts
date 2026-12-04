import "server-only";
import { hashInviteToken, newInviteToken } from "@/lib/founding/tokens";

// Quote link tokens (/q/<token>): 32 random bytes, base64url in the link;
// only the SHA-256 hex is stored (vendor_quote_links.token_hash), the same
// scheme as invitation and claim links. Server-only (node:crypto); the
// shape check and URL helpers live in lib/quote-links.ts.

export function newQuoteLinkToken() {
  return newInviteToken();
}

export function hashQuoteLinkToken(token: string) {
  return hashInviteToken(token);
}
