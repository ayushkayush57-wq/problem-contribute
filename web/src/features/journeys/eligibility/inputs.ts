/** Indian-format input helpers. Money is handled as whole rupees / integer paise; never floating point drift into paise. */

const UNIT = new Map<string, number>([
  ['k', 1_000], ['thousand', 1_000], ['l', 100_000], ['lac', 100_000], ['lacs', 100_000], ['lakh', 100_000], ['lakhs', 100_000],
  ['cr', 10_000_000], ['crore', 10_000_000], ['crores', 10_000_000],
]);

/**
 * "5,00,000", "5 lakh", "2.5 cr", "50k", "₹ 7.5L" -> rupees (integer). Returns null when it cannot be understood.
 * Fractions of a rupee are not accepted in this form (the engine works from whole rupees).
 */
export function parseRupees(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/[₹,]/g, '').replace(/^rs\.?\s*/, '').trim();
  const m = /^(\d+(?:\.\d{1,3})?)\s*([a-z]*)$/.exec(t);
  if (!m) return null;
  const mult = m[2] ? UNIT.get(m[2]) : 1;
  if (mult === undefined) return null;
  const rupees = Math.round(Number(m[1]) * mult);
  return Number.isFinite(rupees) && Number.isSafeInteger(rupees) ? rupees : null;
}
export const rupeesToMinor = (r: number): number => r * 100;

/** 500000 -> "₹5,00,000"; used by the live helper under money inputs. */
export function formatRupees(r: number): string {
  return `₹${new Intl.NumberFormat('en-IN').format(r)}`;
}
/** 500000 -> "5 lakh"; 12500000 -> "1.25 crore"; <1000 -> "". */
export function inWords(r: number): string {
  const trim = (n: number) => String(Math.round(n * 100) / 100);
  if (r >= 10_000_000) return `${trim(r / 10_000_000)} crore`;
  if (r >= 100_000) return `${trim(r / 100_000)} lakh`;
  if (r >= 1_000) return `${trim(r / 1_000)} thousand`;
  return '';
}

export const PINCODE_RE = /^[1-9]\d{5}$/;
export const isValidPincode = (s: string): boolean => PINCODE_RE.test(s.trim());

/** Format hint only (AAAAA9999A). PAN is not collected by the eligibility check; exported for the consented credit step. */
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const isValidPan = (s: string): boolean => PAN_RE.test(s.trim().toUpperCase());

export function ageOn(dob: string, today: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  let age = today.getUTCFullYear() - y;
  if (today.getUTCMonth() + 1 < mo || (today.getUTCMonth() + 1 === mo && today.getUTCDate() < d)) age -= 1;
  return age;
}
