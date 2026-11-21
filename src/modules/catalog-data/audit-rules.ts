import { columnsFor } from './column-specs';
import { isFilled, ScoredProduct, SourceMap, sourcedOk, valueOf } from './completeness';

export type Severity = 'error' | 'warning';
export interface AuditFinding {
  rule: string;
  severity: Severity;
  productId: string;
  productName: string;
  slug: string;
  detail: string;
  /** Column key to open in the Fill in fields screen, when the finding is about a single field. */
  fieldKey?: string;
}

export const RULES: Record<string, { label: string; severity: Severity }> = {
  contradiction: { label: 'Contradictory fields (a minimum above its maximum)', severity: 'error' },
  rate_out_of_band: { label: 'Rate outside a sane band', severity: 'error' },
  zero_as_unknown: {
    label: 'Zero stored where zero would read as "no requirement"',
    severity: 'error',
  },
  unsourced_figure: {
    label: 'Regulated figure with no source URL (or no year)',
    severity: 'warning',
  },
  missing_document: { label: 'Missing key-fact or policy document link', severity: 'warning' },
  hidden_but_live: { label: 'Published but hidden from the public list', severity: 'error' },
  stale_verification: { label: 'Not verified recently', severity: 'warning' },
  category_empty: { label: 'Category with no products', severity: 'warning' },
};

/** Annual rate sanity band in basis points. Outside it is almost certainly a unit slip (10.5 stored as 105 or 10500). */
export const RATE_BAND_BPS = { min: 300, max: 4800 };
export const STALE_AFTER_DAYS = 90;

type Dict = Record<string, unknown>;
const num = (v: unknown): number | null =>
  typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : null;

const PAIRS: [string, string, string][] = [
  ['minRateBps', 'maxRateBps', 'interest rate'],
  ['minAmountMinor', 'maxAmountMinor', 'loan amount'],
  ['minTenureMonths', 'maxTenureMonths', 'tenure'],
  ['minAge', 'maxAge', 'age'],
  ['processingFeeBpsMin', 'processingFeeBpsMax', 'processing fee'],
  ['aprMinBps', 'aprMaxBps', 'APR'],
  ['minCoverMinor', 'maxCoverMinor', 'cover'],
  ['minEntryAge', 'maxEntryAge', 'entry age'],
  ['minTermYears', 'maxTermYears', 'term'],
  ['idvMinMinor', 'idvMaxMinor', 'IDV'],
];

/** Pure contradiction check, also used by the field editor to refuse a save that would create one. */
export function contradictions(p: ScoredProduct): { fields: string[]; detail: string }[] {
  const out: { fields: string[]; detail: string }[] = [];
  for (const d of [p.loan, p.insurance] as (Dict | null)[]) {
    if (!d) continue;
    for (const [lo, hi, what] of PAIRS) {
      const a = num(d[lo]);
      const b = num(d[hi]);
      if (a !== null && b !== null && a > b)
        out.push({
          fields: [lo, hi],
          detail: `minimum ${what} (${a}) is above the maximum (${b})`,
        });
    }
  }
  const l = p.loan;
  if (l) {
    const apr = num(l.aprBps);
    const minRate = num(l.minRateBps);
    if (apr !== null && minRate !== null && apr < minRate)
      out.push({
        fields: ['aprBps', 'minRateBps'],
        detail: `APR (${apr} bps) is below the lowest interest rate (${minRate} bps)`,
      });
  }
  return out;
}

const ZERO_SUSPECT = [
  'minCreditScore',
  'minMonthlyIncomeMinor',
  'minWorkExperienceMonths',
  'minBusinessVintageMonths',
  'minTurnoverMinor',
  'minAge',
  'minCoverMinor',
  'minAmountMinor',
  'minRateBps',
  'maxRateBps',
  'aprBps',
  'claimSettlementRatioBps',
  'premiumFromMinor',
  'maxTenureMonths',
  'maxTermYears',
];

export function auditProduct(p: ScoredProduct, now = new Date()): AuditFinding[] {
  const base = { productId: p.id, productName: p.name, slug: p.slug };
  const out: AuditFinding[] = [];
  const add = (rule: string, detail: string, fieldKey?: string) =>
    out.push({ rule, severity: RULES[rule]!.severity, ...base, detail, fieldKey });

  for (const c of contradictions(p)) add('contradiction', c.detail);

  const l = p.loan as Dict | null;
  if (l) {
    for (const f of ['minRateBps', 'maxRateBps', 'aprBps'] as const) {
      const v = num(l[f]);
      if (v !== null && v > 0 && (v < RATE_BAND_BPS.min || v > RATE_BAND_BPS.max))
        add(
          'rate_out_of_band',
          `${f} is ${v} bps (${(v / 100).toFixed(2)}%); sane band is ${RATE_BAND_BPS.min}-${RATE_BAND_BPS.max} bps`,
          `loan.${f}`,
        );
    }
  }
  for (const d of [p.loan, p.insurance] as (Dict | null)[])
    if (d)
      for (const f of ZERO_SUSPECT)
        if (num(d[f]) === 0)
          add(
            'zero_as_unknown',
            `${f} is 0. If the provider does not publish it, clear the field: 0 reads as "no requirement"`,
            `${p.loan ? 'loan' : 'insurance'}.${f}`,
          );

  // provenance: every filled regulated column needs a source (and a year where the column needs one)
  const sources = (p.fieldSources ?? {}) as SourceMap;
  const family = p.category.vertical === 'LOAN' ? 'loan' : 'insurance';
  const cols = columnsFor(family, p.category.key);
  for (const c of cols) {
    if (!c.regulated) continue;
    const filled = isFilled(valueOf(c, p));
    if (filled && sourcedOk(c, filled, sources) === false)
      add(
        'unsourced_figure',
        `${c.label} has a value but no source URL${c.needsYear ? ' and year' : ''}`,
        c.key,
      );
  }

  if (l && !l.kfsUrl) add('missing_document', 'No Key Fact Statement URL', 'loan.kfsUrl');
  if (p.insurance && !p.insurance.policyWordingUrl && !p.insurance.brochureUrl)
    add('missing_document', 'No policy wording or brochure URL', 'insurance.policyWordingUrl');

  if (p.status === 'PUBLISHED') {
    const why: string[] = [];
    if (!p.enabled) why.push('product is disabled');
    if (p.partner.status !== 'APPROVED') why.push(`provider is ${p.partner.status}`);
    if (!p.category.active) why.push('category is inactive');
    if (why.length)
      add(
        'hidden_but_live',
        `Published but hidden from the public list: ${why.join(', ')}. Its own URL may still render.`,
      );
  }

  if (p.lastVerifiedAt) {
    const days = Math.floor((now.getTime() - p.lastVerifiedAt.getTime()) / 86_400_000);
    if (days > STALE_AFTER_DAYS)
      add('stale_verification', `Last verified ${days} days ago`, 'product.lastVerifiedAt');
  } else add('stale_verification', 'Never verified', 'product.lastVerifiedAt');

  return out;
}
