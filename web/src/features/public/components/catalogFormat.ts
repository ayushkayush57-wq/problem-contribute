import { formatBps, formatPaise } from '@/lib/formatting';
import type { CategoryField, PublicFee, PublicSlab } from '../types';

/** Data older than this many days carries a stale-data warning (PRD E1: every number has a verification date). */
export const STALE_AFTER_DAYS = 90;
const DAY = 86_400_000;

export function staleness(lastVerifiedAt: string | null | undefined, now: Date = new Date(), staleAfterDays: number = STALE_AFTER_DAYS): { stale: boolean; ageDays: number | null } {
  if (!lastVerifiedAt) return { stale: true, ageDays: null };
  const t = new Date(lastVerifiedAt).getTime();
  if (Number.isNaN(t)) return { stale: true, ageDays: null };
  const ageDays = Math.max(0, Math.floor((now.getTime() - t) / DAY));
  return { stale: ageDays > staleAfterDays, ageDays };
}

/** Financial year label from its start year: 2024 -> "FY 2024-25". */
export const fyText = (year: number): string => `FY ${year}-${String((year + 1) % 100).padStart(2, '0')}`;

/** "98.1%" from basis points, two decimals max. */
export const pctText = (bps: number | null | undefined): string | null => (bps === null || bps === undefined ? null : formatBps(bps));

export function feeAmountText(f: Pick<PublicFee, 'flatMinor' | 'percentBps' | 'minMinor' | 'maxMinor' | 'gstApplicable'>): string {
  const parts: string[] = [];
  if (f.flatMinor !== null) parts.push(BigInt(f.flatMinor) === 0n ? 'Nil' : formatPaise(f.flatMinor));
  if (f.percentBps !== null) parts.push(f.percentBps === 0 ? 'Nil' : formatBps(f.percentBps));
  let t = parts.join(' + ') || 'Amount not supplied';
  const bounds: string[] = [];
  if (f.minMinor !== null) bounds.push(`min ${formatPaise(f.minMinor)}`);
  if (f.maxMinor !== null) bounds.push(`max ${formatPaise(f.maxMinor)}`);
  if (bounds.length) t += ` (${bounds.join(', ')})`;
  return t;
}

export const FEE_KIND_LABEL: Record<string, string> = {
  PROCESSING: 'Processing', PREPAYMENT: 'Prepayment', FORECLOSURE: 'Foreclosure', PART_PAYMENT: 'Part-payment', LATE_PAYMENT: 'Late payment', BOUNCE: 'Bounce',
  CONVERSION: 'Conversion', STAMP_DUTY: 'Stamp duty', LEGAL: 'Legal', VALUATION: 'Valuation', DOCUMENTATION: 'Documentation', INSURANCE: 'Insurance', CERSAI: 'CERSAI', OTHER: 'Other',
};

/** Which customer profile a rate slab applies to, e.g. "Score 750-900, income from ₹50,000". */
export function slabProfile(s: PublicSlab): string {
  const bits: string[] = [];
  if (s.minScore !== null || s.maxScore !== null) bits.push(`Credit score ${s.minScore ?? 'any'} to ${s.maxScore ?? 'any'}`);
  if (s.minIncomeMinor) bits.push(`income from ${formatPaise(s.minIncomeMinor)} a month`);
  if (s.employerCategory) bits.push(`employer category ${s.employerCategory}`);
  if (s.minLtvBps !== null || s.maxLtvBps !== null) bits.push(`LTV ${s.minLtvBps !== null ? formatBps(s.minLtvBps) : 'any'} to ${s.maxLtvBps !== null ? formatBps(s.maxLtvBps) : 'any'}`);
  if (s.minAmountMinor || s.maxAmountMinor) bits.push(`amount ${s.minAmountMinor ? formatPaise(s.minAmountMinor) : 'any'} to ${s.maxAmountMinor ? formatPaise(s.maxAmountMinor) : 'any'}`);
  if (s.minTenureMonths !== null || s.maxTenureMonths !== null) bits.push(`tenure ${s.minTenureMonths ?? 'any'} to ${s.maxTenureMonths ?? 'any'} months`);
  const t = bits.join(', ');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'All customers';
}

const human = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Renders one stored value for display. null means "not supplied" (never shown as zero or empty). */
export function formatFieldValue(def: Pick<CategoryField, 'type' | 'unit' | 'options'> | undefined, value: unknown): string | null {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return null;
  const optLabel = (v: unknown) => def?.options?.find((o) => o.value === v)?.label ?? human(String(v));
  switch (def?.type) {
    case 'money': return typeof value === 'number' || typeof value === 'string' ? formatPaise(value) : null;
    case 'percent': return typeof value === 'number' ? formatBps(value) : null;
    case 'bool': return value === true ? 'Yes' : value === false ? 'No' : null;
    case 'enum': return optLabel(value);
    case 'list': return Array.isArray(value) ? value.map(optLabel).join(', ') : String(value);
    case 'intlist': return Array.isArray(value) ? value.join(', ') : String(value);
    case 'int': return `${String(value)}${def.unit ? ` ${def.unit}` : ''}`;
    default:
      if (typeof value === 'boolean') return value ? 'Yes' : 'No';
      return Array.isArray(value) ? value.map(String).join(', ') : String(value);
  }
}
