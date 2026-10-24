/** Money arrives as paise integers (strings for BigInt-safety). Never do float math on it. */
export function paiseToRupees(v: string | number | bigint | null | undefined): bigint | null {
  if (v === null || v === undefined || v === '') return null;
  try { return BigInt(v); } catch { return null; }
}
const inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function formatPaise(v: string | number | bigint | null | undefined, opts: { decimals?: boolean } = {}): string {
  const p = paiseToRupees(v);
  if (p === null) return '—';
  const neg = p < 0n; const abs = neg ? -p : p;
  const rupees = abs / 100n; const frac = Number(abs % 100n);
  // Intl formats Number; split to keep precision for very large values.
  const base = opts.decimals ? inr2.format(Number(rupees) + frac / 100) : inr0.format(Number(rupees));
  return neg ? `-${base}` : base;
}
/** Compact Indian style: ₹5 L / ₹2 Cr. */
export function formatPaiseCompact(v: string | number | bigint | null | undefined): string {
  const p = paiseToRupees(v); if (p === null) return '—';
  const r = Number(p / 100n);
  if (r >= 1e7) return `₹${trim(r / 1e7)} Cr`;
  if (r >= 1e5) return `₹${trim(r / 1e5)} L`;
  if (r >= 1e3) return `₹${trim(r / 1e3)} K`;
  return `₹${r}`;
}
const trim = (n: number) => String(Math.round(n * 100) / 100);
export const rupeesToPaise = (r: number | string): number => Math.round(Number(r) * 100);
export const formatBps = (bps: number | null | undefined) => bps === null || bps === undefined ? '—' : `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
export const formatDate = (d: string | Date | null | undefined, withTime = false) => {
  if (!d) return '—';
  const x = typeof d === 'string' ? new Date(d) : d; if (Number.isNaN(x.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}), timeZone: 'Asia/Kolkata' }).format(x);
};
export const formatNumber = (n: number | string | null | undefined) => n === null || n === undefined ? '—' : new Intl.NumberFormat('en-IN').format(Number(n));
export const titleCase = (s: string) => s.toLowerCase().split(/[_\s]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
/** Spreadsheet formula-injection guard for any CSV/XLSX the browser generates. */
export const csvSafe = (v: unknown): string => {
  const s = String(v ?? ''); const q = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(q) ? `"${q.replace(/"/g, '""')}"` : q;
};
