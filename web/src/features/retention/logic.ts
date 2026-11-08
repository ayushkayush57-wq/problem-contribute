import { rupeesToPaise } from '@/lib/formatting';

export type LeadDays = { ok: true; days: number[] } | { ok: false; error: string };

/** "30, 15,7 1" -> [30,15,7,1]; 1..6 unique whole numbers between 0 and 60. */
export function parseLeadDays(text: string): LeadDays {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Enter at least one number of days' };
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 60)) return { ok: false, error: 'Use whole numbers from 0 to 60' };
  const uniq = [...new Set(nums)].sort((a, b) => b - a);
  if (uniq.length > 6) return { ok: false, error: 'At most 6 reminders per item' };
  return { ok: true, days: uniq };
}

/** Rupee text from a form field to a paise string, or undefined when blank / invalid. */
export function rupeesToPaiseString(v: string | undefined): string | undefined {
  const t = (v ?? '').replace(/[,\s]/g, '');
  if (!t) return undefined;
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(t)) return undefined;
  return String(rupeesToPaise(t));
}

export const isRupees = (v: string | undefined): boolean => !v || v.trim() === '' || /^\d{1,13}(\.\d{1,2})?$/.test(v.replace(/[,\s]/g, ''));

export function renewalLabel(days: number): { text: string; tone: 'danger' | 'warning' | 'success' | 'neutral' } {
  if (days < 0) return { text: `Ended ${-days} day${days === -1 ? '' : 's'} ago`, tone: 'danger' };
  if (days === 0) return { text: 'Ends today', tone: 'danger' };
  if (days <= 30) return { text: `Ends in ${days} day${days === 1 ? '' : 's'}`, tone: 'warning' };
  return { text: `Ends in ${days} days`, tone: 'success' };
}

export const POLICY_TYPES: [string, string][] = [
  ['HEALTH', 'Health'], ['TERM_LIFE', 'Term life'], ['LIFE_SAVINGS', 'Life savings / endowment'], ['MOTOR_CAR', 'Car'], ['MOTOR_TWO_WHEELER', 'Two-wheeler'],
  ['TRAVEL', 'Travel'], ['HOME', 'Home'], ['PERSONAL_ACCIDENT', 'Personal accident'], ['OTHER', 'Other'],
];
export const LOAN_TYPES: [string, string][] = [['PERSONAL', 'Personal'], ['HOME', 'Home'], ['CAR', 'Car'], ['EDUCATION', 'Education'], ['BUSINESS', 'Business'], ['GOLD', 'Gold'], ['OTHER', 'Other']];
export const FREQUENCIES: [string, string][] = [['SINGLE', 'Single premium'], ['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['HALF_YEARLY', 'Half-yearly'], ['YEARLY', 'Yearly']];

/** Next EMI date (YYYY-MM-DD) on or after `from`, clamping days 29-31 to month end; mirrors the server rule. */
export function nextEmiDate(emiDay: number, from: Date, tenureEnd?: string | null): string | null {
  let y = from.getFullYear(); let m = from.getMonth();
  const iso = (yy: number, mm: number) => {
    const last = new Date(yy, mm + 1, 0).getDate();
    return `${yy}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(emiDay, last)).padStart(2, '0')}`;
  };
  const start = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
  for (let i = 0; i < 14; i++) {
    const d = iso(y, m);
    if (d >= start) return tenureEnd && d > tenureEnd ? null : d;
    m++; if (m > 11) { m = 0; y++; }
  }
  return null;
}
