import { useSyncExternalStore } from 'react';
import { formatBps, formatPaise } from '@/lib/formatting';
import type { CellValue, CompareCell, CompareFormat, CompareRow } from './types';

export const MIN_COMPARE = 2;
export const MAX_COMPARE = 4;

/* ---------- diff logic ---------- */
export type RowKind = 'missing' | 'common' | 'different';
const canon = (v: CellValue): string => Array.isArray(v) ? JSON.stringify([...v].map(String).sort()) : JSON.stringify(v);

/** missing: nobody supplied it; common: everyone supplied and all equal; different: values differ or only some supplied. */
export function classifyRow(row: Pick<CompareRow, 'cells'>): RowKind {
  const avail = row.cells.filter((c) => c.available);
  if (avail.length === 0) return 'missing';
  if (avail.length < row.cells.length) return 'different';
  const first = canon(avail[0]!.value);
  return avail.every((c) => canon(c.value) === first) ? 'common' : 'different';
}
export function summariseRows(rows: CompareRow[]) {
  const s = { common: 0, different: 0, missing: 0 };
  for (const r of rows) s[classifyRow(r)]++;
  return s;
}

/** Groups consecutive rows by their `group` heading (rows without one stay in a nameless group). */
export function groupRows<T extends { group?: string | null }>(rows: T[]): { group: string | null; rows: T[] }[] {
  const out: { group: string | null; rows: T[] }[] = [];
  for (const r of rows) {
    const g = r.group ?? null;
    const last = out[out.length - 1];
    if (last && last.group === g) last.rows.push(r); else out.push({ group: g, rows: [r] });
  }
  return out;
}

export function formatCell(format: CompareFormat, cell: CompareCell): string {
  if (!cell.available || cell.value === null || cell.value === undefined) return 'Not supplied';
  const v = cell.value;
  switch (format) {
    case 'money': return formatPaise(typeof v === 'boolean' || Array.isArray(v) ? null : v);
    case 'bps': return typeof v === 'number' ? formatBps(v) : String(v);
    case 'months': return `${v} ${v === 1 ? 'month' : 'months'}`;
    case 'percent': return `${v}%`;
    case 'days': return `${v} days`;
    case 'hours': return `${v} ${v === 1 ? 'hour' : 'hours'}`;
    case 'years': return `${v} ${v === 1 ? 'year' : 'years'}`;
    case 'boolean': return v === true || v === 'true' ? 'Yes' : v === false || v === 'false' ? 'No' : String(v);
    case 'list': return Array.isArray(v) ? (v.length ? v.join(', ') : 'None listed') : String(v);
    case 'number': case 'text': default: return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.join(', ') : String(v);
  }
}

/* ---------- tray state (sessionStorage, guarded) ---------- */
export interface TrayItem { slug: string; name: string; category: string; provider?: string }
export type TrayError = 'FULL' | 'CATEGORY';
const KEY = 'fin_compare_v1';

export function nextTray(items: TrayItem[], cand: TrayItem): { items: TrayItem[]; error?: TrayError } {
  if (items.some((i) => i.slug === cand.slug)) return { items };
  if (items.length && items[0]!.category !== cand.category) return { items, error: 'CATEGORY' };
  if (items.length >= MAX_COMPARE) return { items, error: 'FULL' };
  return { items: [...items, cand] };
}

function load(): TrayItem[] {
  try {
    const raw = sessionStorage.getItem(KEY); if (!raw) return [];
    const p: unknown = JSON.parse(raw); if (!Array.isArray(p)) return [];
    return p.filter((i): i is TrayItem => !!i && typeof i.slug === 'string' && typeof i.name === 'string' && typeof i.category === 'string').slice(0, MAX_COMPARE);
  } catch { return []; }
}
let state: TrayItem[] | null = null;
const listeners = new Set<() => void>();
const snap = () => (state ??= load());
function commit(items: TrayItem[]) {
  state = items;
  try { sessionStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage unavailable: keep in memory */ }
  listeners.forEach((l) => l());
}
export const addToTray = (c: TrayItem): TrayError | undefined => { const r = nextTray(snap(), c); if (!r.error) commit(r.items); return r.error; };
export const removeFromTray = (slug: string) => commit(snap().filter((i) => i.slug !== slug));
export const clearTray = () => commit([]);
export const setTray = (items: TrayItem[]) => commit(items.slice(0, MAX_COMPARE));
export function useTray(): TrayItem[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, snap, () => []);
}
export const _resetTrayForTests = () => { state = null; };

export const parseSlugs = (raw: string | null): string[] =>
  Array.from(new Set((raw ?? '').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)))).slice(0, MAX_COMPARE);
