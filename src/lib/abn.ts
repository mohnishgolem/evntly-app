// Australian Business Number checks (ATO algorithm): subtract 1 from the
// first digit, weight each digit, and the sum must be divisible by 89.
const WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

/** Digits only, or null if empty. Accepts "12 345 678 901" style input. */
export function normalizeAbn(input: string | null | undefined) {
  const digits = (input ?? "").replace(/\s+/g, "");
  return digits === "" ? null : digits;
}

export function isValidAbn(input: string | null | undefined) {
  const abn = normalizeAbn(input);
  if (!abn || !/^\d{11}$/.test(abn)) return false;
  const digits = abn.split("").map(Number);
  digits[0] -= 1;
  const sum = digits.reduce((total, d, i) => total + d * WEIGHTS[i], 0);
  return sum % 89 === 0;
}

/**
 * The ABN is optional for vendors (feedback to Sai, 8 Dec 2026). One that is
 * entered must still be valid: this is what every form says when it isn't.
 */
export const ABN_INVALID = "That ABN isn't valid. Check the 11 digits on abr.business.gov.au, or leave it blank and add it later.";

/** Help text under every optional ABN field. */
export const ABN_OPTIONAL_HELP = "Optional. You can add it later from Edit listing. If you add it, it's shown on your listing and booking invoices.";

/** Blank is fine (the ABN is optional); anything typed must be a valid ABN. */
export function abnBlankOrValid(input: string | null | undefined) {
  return !normalizeAbn(input) || isValidAbn(input);
}

/** Show the "isn't valid" hint only once it can't be a half-typed ABN (11+ digits or a non-digit). */
export function abnLooksWrong(input: string | null | undefined) {
  const abn = normalizeAbn(input);
  return !!abn && (abn.length >= 11 || /\D/.test(abn)) && !isValidAbn(abn);
}

/** "51824753556" -> "51 824 753 556" */
export function formatAbn(abn: string | null | undefined) {
  const digits = normalizeAbn(abn);
  if (!digits || digits.length !== 11) return abn ?? "";
  return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
}
