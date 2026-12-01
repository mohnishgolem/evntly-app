// Vendors type prices the way they write them: "$500", "1,500", "$2,000.00".
// Read those as whole dollars. Pure, so it's unit-tested.

/** "" when empty, whole dollars when it reads as a price, null otherwise. */
export function parseDollars(v: unknown): number | "" | null {
  if (v == null) return "";
  const s = String(v).replace(/[$,\s]/g, "").replace(/^AUD/i, "");
  if (s === "") return "";
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s));
}

/** Keeps only digits as the vendor types (the $ is shown beside the field). */
export const digitsOnly = (v: string) => v.replace(/\D/g, "").slice(0, 7);
