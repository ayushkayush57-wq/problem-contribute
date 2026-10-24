/**
 * Unit converters for the product form. Money is entered in rupees and sent as integer paise;
 * rates are entered as percent and sent as integer basis points. String maths only: no float rounding.
 */
const DEC2 = /^\d+(\.\d{1,2})?$/;

/** "1,50,000.50" -> 15000050. Returns null for blank input and NaN for invalid input. */
export function rupeesToPaiseInt(input: string | null | undefined): number | null {
  const s = (input ?? '').trim().replace(/,/g, '');
  if (s === '') return null;
  if (!DEC2.test(s)) return Number.NaN;
  const [whole = '0', frac = ''] = s.split('.');
  const n = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(n) ? n : Number.NaN;
}

/** Percent text -> bps integer ("10.5" -> 1050). */
export function percentToBps(input: string | null | undefined): number | null {
  const s = (input ?? '').trim();
  if (s === '') return null;
  if (!DEC2.test(s)) return Number.NaN;
  const [whole = '0', frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** paise (string/number from the API) -> rupee text for an input. */
export function paiseToRupeeText(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  let p: bigint;
  try { p = BigInt(v); } catch { return ''; }
  const whole = p / 100n; const frac = Number(p % 100n);
  return frac === 0 ? whole.toString() : `${whole}.${String(frac).padStart(2, '0')}`;
}

export function bpsToPercentText(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v); if (!Number.isFinite(n)) return '';
  const whole = Math.trunc(n / 100); const frac = Math.abs(n % 100);
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

/** Optional integer text -> number | null | NaN (invalid). */
export function intOrNull(input: string | null | undefined): number | null {
  const s = (input ?? '').trim();
  if (s === '') return null;
  return /^\d+$/.test(s) ? Number(s) : Number.NaN;
}

/** One entry per line, blanks dropped. */
export const linesToList = (s: string | null | undefined): string[] => (s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
export const listToLines = (l: string[] | null | undefined): string => (l ?? []).join('\n');
export const commaToList = (s: string | null | undefined): string[] => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
