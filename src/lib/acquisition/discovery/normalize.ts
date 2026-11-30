// Identity normalisers. Keep in step with the SQL twins in
// supabase/migrations/20261202090000_vendor_discovery.sql
// (discovery_norm_name / _domain) and normalize_instagram() from
// 20261201090000; the tests pin both.

/** "The Petal & Stem Co. Pty Ltd" → "petal and stem". */
export function normalizeName(value: string | null | undefined): string | null {
  const v = (value ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(pty|ltd|limited|co|the)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return v || null;
}

/** "https://WWW.Example.com.au/about" → "example.com.au". */
export function websiteDomain(value: string | null | undefined): string | null {
  const v = (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[:/?#].*$/, "");
  return v || null;
}

/** "@Name", "instagram.com/name/" → "name". Null when it isn't a handle. */
export function instagramHandle(value: string | null | undefined): string | null {
  const v = (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?((www|m)\.)?(instagram\.com|instagr\.am)\//, "")
    .replace(/^@|[/?#].*$/g, "");
  return /^[a-z0-9._]{1,30}$/.test(v) ? v : null;
}

/** Digits only, 11 long, valid ABN checksum (ATO algorithm), else null. */
export function normalizeAbn(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 11 && abnChecksumOk(digits) ? digits : null;
}

const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
export function abnChecksumOk(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  const sum = digits.split("").reduce((acc, d, i) => acc + (Number(d) - (i === 0 ? 1 : 0)) * ABN_WEIGHTS[i], 0);
  return sum % 89 === 0;
}

export function normalizePerson(value: string | null | undefined): string | null {
  const v = (value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return v || null;
}

/** Token-set similarity of two normalised names (0–1), for "possible" matches. */
export function nameSimilarity(a: string | null, b: string | null): number {
  if (!a || !b) return 0;
  const ta = new Set(a.split(" ").filter((t) => t.length > 1));
  const tb = new Set(b.split(" ").filter((t) => t.length > 1));
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / Math.max(ta.size, tb.size);
}
