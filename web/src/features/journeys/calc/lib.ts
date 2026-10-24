/** Pure helpers for calculator inputs. UI works in rupees/percent; the API takes integer paise/bps. */
export const MAX_PRINCIPAL_MINOR = 1_000_000_000_000; // 1e12 paise = Rs 1,000 crore
export const MAX_TENURE_MONTHS = 480;
export const MAX_RATE_BPS = 10_000;

export interface Limits { maxPrincipalMinor: number; maxTenureMonths: number; maxRateBps: number }
export const DEFAULT_LIMITS: Limits = { maxPrincipalMinor: MAX_PRINCIPAL_MINOR, maxTenureMonths: MAX_TENURE_MONTHS, maxRateBps: MAX_RATE_BPS };

/** Rupees (may have up to 2 decimals) -> integer paise. Returns null for non-finite/negative input. */
export function toPaise(rupees: number | string): number | null {
  if (rupees === '' || rupees === null) return null;
  const n = typeof rupees === 'number' ? rupees : Number(rupees);
  if (!Number.isFinite(n) || n < 0) return null;
  // Round on a decimal string basis to avoid 1.005*100 = 100.49999 style drift.
  return Math.round(Number((n * 100).toPrecision(15)));
}
export const fromPaise = (paise: number): number => paise / 100;
/** Percent per annum (e.g. 10.5) -> basis points (1050). */
export function percentToBps(pct: number | string): number | null {
  if (pct === '') return null;
  const n = Number(pct);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(Number((n * 100).toPrecision(15)));
}
export const bpsToPercent = (bps: number) => bps / 100;

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Returns an error message when `value` is outside [min,max] (or not a finite number), else null. */
export function boundsError(value: number | null | undefined, min: number, max: number, unit = ''): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Enter a number';
  if (value < min) return `Minimum is ${min.toLocaleString('en-IN')}${unit}`;
  if (value > max) return `Maximum is ${max.toLocaleString('en-IN')}${unit}`;
  return null;
}

/** Parse what a user typed into a numeric input. Commas/spaces are tolerated; empty -> null. */
export function parseNumeric(text: string): number | null {
  const t = text.replace(/[,\s₹]/g, '');
  if (t === '' || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
