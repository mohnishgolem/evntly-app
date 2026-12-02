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

/** Digits, plus one decimal point and up to 2 cents when `cents` is on. */
export function moneyChars(v: string, cents = false): string {
  if (!cents) return digitsOnly(v);
  const s = v.replace(/[^\d.]/g, "");
  const dot = s.indexOf(".");
  if (dot === -1) return s.slice(0, 7);
  return (s.slice(0, dot).slice(0, 7) + "." + s.slice(dot + 1).replace(/\./g, "").slice(0, 2));
}
