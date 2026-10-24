import type { ProductQuery, SortKey, Vertical } from './types';

export const SORT_OPTIONS: { value: '' | SortKey; label: string }[] = [
  { value: '', label: 'Featured order' },
  { value: 'name', label: 'Name (A-Z)' },
  { value: 'rate_asc', label: 'Interest rate (low to high)' },
  { value: 'updated', label: 'Recently updated' },
];
export const PAGE_SIZE = 12;
/** URL-backed filter state (strings only; stable object for useUrlFilters). */
export const LIST_DEFAULTS = { q: '', city: '', amount: '', sort: '' } as const;
export type ListFilters = { [K in keyof typeof LIST_DEFAULTS]: string };

/** Rupees typed by a user (e.g. "5,00,000" or "250000.50") to integer paise; undefined if invalid. */
export function rupeesToMinor(input: string): number | undefined {
  const s = input.replace(/[,\s₹]/g, '');
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return undefined;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
  return minor >= 0 && minor <= 1_000_000_000_000 ? minor : undefined;
}

export function buildProductQuery(scope: { category?: string; vertical?: Vertical }, f: ListFilters, pageNo: number, pageSize = PAGE_SIZE): ProductQuery {
  const q: ProductQuery = { page: Math.max(1, Math.floor(pageNo) || 1), pageSize };
  if (scope.category) q.category = scope.category;
  if (scope.vertical) q.vertical = scope.vertical;
  const text = f.q.trim().slice(0, 100); if (text) q.q = text;
  const city = f.city.trim().slice(0, 60); if (city) q.city = city;
  const amt = rupeesToMinor(f.amount); if (amt !== undefined && amt > 0) q.amountMinor = amt;
  if (f.sort === 'name' || f.sort === 'rate_asc' || f.sort === 'updated') q.sort = f.sort;
  return q;
}
