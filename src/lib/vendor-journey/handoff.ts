import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

// Carrying a listing draft across devices through the sign-in email.
//
// The draft lives behind an httpOnly cookie on the browser that started (or
// opened the claim link for) it. When that browser asks for a sign-in code,
// the email also holds a link; tapped on another phone or computer, the
// link signs the person in THERE, where there is no draft cookie. So the
// link's `next` carries a sealed handoff: the draft token, the email the
// code was sent to and an expiry, encrypted and authenticated (AES-256-GCM)
// with a server-only key. /become-a-vendor/continue opens it and sets the
// draft cookie only for an account signed in with that same email.
//
// This grants nothing new: whoever holds the cookie can already email
// themselves the private link (emailDraftLink), and every rule on who may
// SAVE the draft (email-bound prepared drafts, ownership codes) still runs
// on the cookie as before. Pure apart from the key, so it's unit-tested.

const VERSION = "1";
const HANDOFF_HOURS = 24;
const TAG_BYTES = 16; // full-length GCM tag

/** Key: DRAFT_HANDOFF_SECRET, else derived from the service-role key. Null = handoff off. */
function handoffKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const secret = env.DRAFT_HANDOFF_SECRET || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || secret.length < 16) return null;
  return Buffer.from(hkdfSync("sha256", secret, "evntly", "draft-handoff-v1", 32));
}

const norm = (e: string) => e.trim().toLowerCase();
const emailTag = (email: string) => createHash("sha256").update(norm(email)).digest("base64url").slice(0, 22);

export type Handoff = { token: string; email: string };

/** Sealed, URL-safe string for `?h=` (≈ 120 characters). */
export function sealHandoff(h: Handoff, now = Date.now(), env?: NodeJS.ProcessEnv): string | null {
  const key = handoffKey(env);
  if (!key || !h.token || !h.email) return null;
  const exp = Math.floor(now / 1000) + HANDOFF_HOURS * 3600;
  // Only a hash of the email goes in: the link never shows the address.
  const plain = JSON.stringify([h.token, emailTag(h.email), exp]);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(VERSION));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return VERSION + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/**
 * The draft token, if `sealed` is genuine, unexpired and was made for
 * `signedInEmail`. Anything else (tampered, expired, another account) → null.
 */
export function openHandoff(sealed: unknown, signedInEmail: string | null | undefined, now = Date.now(), env?: NodeJS.ProcessEnv): string | null {
  const key = handoffKey(env);
  if (!key || typeof sealed !== "string" || sealed.length > 400 || !signedInEmail || !sealed.startsWith(VERSION)) return null;
  try {
    const raw = Buffer.from(sealed.slice(VERSION.length), "base64url");
    if (raw.length < 12 + TAG_BYTES + 2) return null;
    // The tag length is pinned, so a shortened (forged) tag is refused.
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(VERSION));
    decipher.setAuthTag(raw.subarray(12, 12 + TAG_BYTES));
    const plain = Buffer.concat([decipher.update(raw.subarray(12 + TAG_BYTES)), decipher.final()]).toString("utf8");
    const [token, tag, exp] = JSON.parse(plain) as [unknown, unknown, unknown];
    if (typeof token !== "string" || typeof tag !== "string" || typeof exp !== "number") return null;
    if (exp * 1000 < now) return null;
    if (tag !== emailTag(signedInEmail)) return null;
    return token;
  } catch {
    return null;
  }
}

export const CONTINUE_PATH = "/become-a-vendor/continue";

/** Where a sign-in from the listing journey lands: with a handoff when there's a draft to carry. */
export function continuePath(sealed: string | null): string {
  return sealed ? `${CONTINUE_PATH}?h=${sealed}` : CONTINUE_PATH;
}
