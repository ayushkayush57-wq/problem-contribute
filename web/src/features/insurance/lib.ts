import { formatBps, formatNumber, formatPaise, formatPaiseCompact } from '@/lib/formatting';
import type { Quote, ResultFilters, Vertical } from './types';

/** Mirrors the backend: GST is applied once on (base + selected add-ons), rounded half-up, in paise. */
export function repricePaise(q: Pick<Quote, 'premium'>, selected: ReadonlySet<string>): { subtotal: bigint; gst: bigint; total: bigint } {
  const add = q.premium.riders.filter((r) => selected.has(r.key)).reduce((a, r) => a + BigInt(r.premiumMinor), 0n);
  const subtotal = BigInt(q.premium.basePremiumMinor) + add;
  const gst = (subtotal * BigInt(q.premium.gstBps) + 5000n) / 10000n;
  return { subtotal, gst, total: subtotal + gst };
}

export const defaultSelected = (q: Pick<Quote, 'premium'>): Set<string> => new Set(q.premium.riders.filter((r) => r.selected).map((r) => r.key));

export const DEFAULT_FILTERS: ResultFilters = { insurer: [], features: [], maxPremiumRupees: '', minCsrBps: '', minNetwork: '', sort: 'premium_asc' };

export function filtersFromParams(sp: URLSearchParams): ResultFilters {
  const list = (k: string) => (sp.get(k) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const sort = sp.get('sort');
  return {
    insurer: list('insurer'),
    features: list('features'),
    maxPremiumRupees: /^\d{1,9}$/.test(sp.get('maxPremium') ?? '') ? sp.get('maxPremium')! : '',
    minCsrBps: /^\d{1,5}$/.test(sp.get('minCsr') ?? '') ? sp.get('minCsr')! : '',
    minNetwork: /^\d{1,6}$/.test(sp.get('minNetwork') ?? '') ? sp.get('minNetwork')! : '',
    sort: sort && ['premium_asc', 'premium_desc', 'csr', 'popularity', 'cover'].includes(sort) ? sort : 'premium_asc',
  };
}
export function filtersToParams(f: ResultFilters): Record<string, string> {
  const o: Record<string, string> = {};
  if (f.insurer.length) o.insurer = f.insurer.join(',');
  if (f.features.length) o.features = f.features.join(',');
  if (f.maxPremiumRupees) o.maxPremium = f.maxPremiumRupees;
  if (f.minCsrBps) o.minCsr = f.minCsrBps;
  if (f.minNetwork) o.minNetwork = f.minNetwork;
  if (f.sort !== 'premium_asc') o.sort = f.sort;
  return o;
}
export const activeFilterCount = (f: ResultFilters) => f.insurer.length + f.features.length + (f.maxPremiumRupees ? 1 : 0) + (f.minCsrBps ? 1 : 0) + (f.minNetwork ? 1 : 0);

export const FEATURE_FILTERS: Record<Vertical, { key: string; label: string }[]> = {
  health: [{ key: 'cashless', label: 'Cashless network' }, { key: 'restoration', label: 'Restoration benefit' }, { key: 'no_copay', label: 'No co-payment' }, { key: 'opd', label: 'OPD cover' }, { key: 'maternity', label: 'Maternity cover' }, { key: 'ayush', label: 'AYUSH cover' }, { key: 'lifelong_renewal', label: 'Lifelong renewal' }],
  term: [],
  car: [{ key: 'cashless', label: 'Cashless garages' }, { key: 'zero_dep', label: 'Zero depreciation available' }],
  two_wheeler: [{ key: 'cashless', label: 'Cashless garages' }, { key: 'zero_dep', label: 'Zero depreciation available' }],
  travel: [],
};
export const SORTS = [
  { value: 'premium_asc', label: 'Premium: low to high' },
  { value: 'premium_desc', label: 'Premium: high to low' },
  { value: 'csr', label: 'Claim settlement ratio: high to low' },
  { value: 'popularity', label: 'Catalogue order' },
  { value: 'cover', label: 'Cover: high to low' },
];
export const sortExplanation = (sort: string): string =>
  ({
    premium_asc: 'Ordered by total annual premium, lowest first.',
    premium_desc: 'Ordered by total annual premium, highest first.',
    csr: 'Ordered by the claim settlement ratio each insurer supplied, highest first. Plans without a supplied ratio come last.',
    popularity: 'Ordered by our catalogue order, which is editorial and not based on sales or payments.',
    cover: 'Ordered by sum insured, highest first.',
  })[sort] ?? '';

// ───────────── comparison ─────────────
export interface CompareRow { key: string; label: string; cells: (string | null)[]; differs: boolean }

const yesNo = (v: boolean | null) => (v === null ? null : v ? 'Yes' : 'No');
const days = (v: number | null) => (v === null ? null : `${v} days`);
const csrText = (q: Quote): string | null => {
  const c = q.features.csr;
  if (!c) return null;
  return `${formatBps(c.bps)}${c.year ? ` (FY${c.year})` : ''}${c.source ? `, ${c.source}` : ''}`;
};

/** Canonical side-by-side rows. `null` cells render as "Not supplied". Only meaningful rows (>=1 supplied value) are returned. */
export function comparisonRows(quotes: Quote[], selected: Map<string, ReadonlySet<string>> = new Map()): CompareRow[] {
  const total = (q: Quote) => formatPaise(repricePaise(q, selected.get(q.id) ?? defaultSelected(q)).total);
  const defs: [string, string, (q: Quote) => string | null][] = [
    ['premium', 'Annual premium (incl. GST)', total],
    ['cover', 'Cover / IDV', (q) => (q.sumInsuredMinor ? formatPaiseCompact(q.sumInsuredMinor) : null)],
    ['term', 'Policy term', (q) => (q.termYears && q.termYears > 1 ? `${q.termYears} years` : null)],
    ['csr', 'Claim settlement ratio', csrText],
    ['hospitals', 'Network hospitals', (q) => (q.features.networkHospitals === null ? null : formatNumber(q.features.networkHospitals))],
    ['garages', 'Network garages', (q) => (q.features.networkGarages === null ? null : formatNumber(q.features.networkGarages))],
    ['cashless', 'Cashless', (q) => yesNo(q.features.cashless)],
    ['roomRent', 'Room rent limit', (q) => q.features.roomRent],
    ['copay', 'Co-payment', (q) => (q.features.copayPercent === null ? null : `${q.features.copayPercent}%`)],
    ['waiting', 'Initial waiting period', (q) => days(q.features.waitingPeriodDays)],
    ['pre', 'Pre-hospitalisation', (q) => days(q.features.preHospDays)],
    ['post', 'Post-hospitalisation', (q) => days(q.features.postHospDays)],
    ['daycare', 'Day-care procedures', (q) => (q.features.dayCareCount === null ? null : formatNumber(q.features.dayCareCount))],
    ['restore', 'Restoration benefit', (q) => yesNo(q.features.restorationBenefit)],
    ['ncb', 'No-claim bonus', (q) => (q.features.noClaimBonusBps !== null ? formatBps(q.features.noClaimBonusBps) : q.features.ncbBps !== null ? formatBps(q.features.ncbBps) : null)],
    ['ayush', 'AYUSH treatment', (q) => yesNo(q.features.ayushCovered)],
    ['opd', 'OPD cover', (q) => yesNo(q.features.opdCovered)],
    ['maternity', 'Maternity cover', (q) => yesNo(q.features.maternityCovered)],
    ['lifelong', 'Lifelong renewal', (q) => yesNo(q.features.lifelongRenewal)],
    ['zerodep', 'Zero depreciation', (q) => yesNo(q.features.zeroDepAvailable)],
    ['smoker', 'Smoker / non-smoker rates', (q) => yesNo(q.features.smokerDifferentiated)],
    ['payout', 'Payout options', (q) => (q.features.payoutOptions?.length ? q.features.payoutOptions.map((p) => p.toLowerCase().replace(/_/g, ' ')).join(', ') : null)],
    ['trip', 'Trip type', (q) => q.features.tripType],
    ['geo', 'Geography', (q) => (q.features.geography?.length ? q.features.geography.join(', ') : null)],
    ['freelook', 'Free-look period', (q) => days(q.features.freeLookDays)],
    ['uin', 'UIN', (q) => q.features.uin],
    ['addons', 'Add-ons available', (q) => (q.premium.riders.length ? `${q.premium.riders.length}` : null)],
  ];
  return defs
    .map(([key, label, f]) => {
      const cells = quotes.map(f);
      return { key, label, cells, differs: new Set(cells.map((c) => c ?? '\u0000')).size > 1 };
    })
    .filter((r) => r.cells.some((c) => c !== null) || r.key === 'premium');
}
