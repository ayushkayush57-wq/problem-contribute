import { auditProduct, contradictions } from '../../src/modules/catalog-data/audit-rules';
import { columnsFor } from '../../src/modules/catalog-data/column-specs';
import {
  catalogueAverage,
  isFilled,
  ScoredProduct,
  scoreProduct,
} from '../../src/modules/catalog-data/completeness';
import { formatValue, parseInput } from '../../src/modules/catalog-data/field-codec';

const col = (family: 'loan' | 'insurance', category: string, key: string) => {
  const c = columnsFor(family, category).find((x) => x.key === key);
  if (!c) throw new Error(`no column ${key}`);
  return c;
};

const loanProduct = (
  loan: Record<string, unknown> | null,
  over: Record<string, unknown> = {},
): ScoredProduct =>
  ({
    id: 'p1',
    slug: 'p-1',
    name: 'P1',
    status: 'DRAFT',
    enabled: true,
    isSample: false,
    version: 1,
    summary: 'A loan',
    benefits: [],
    faqs: [],
    disclaimers: [],
    documentsRequired: [],
    fieldSources: {},
    lastVerifiedAt: new Date(),
    category: { key: 'personal_loan', vertical: 'LOAN', active: true, name: 'Personal Loan' },
    partner: { id: 'x', publicId: 'x', displayName: 'Lender', status: 'APPROVED' },
    loan,
    insurance: null,
    attributes: [],
    loanFees: [],
    riders: [],
    ...over,
  }) as unknown as ScoredProduct;

describe('isFilled', () => {
  it('treats false and 0 as filled, blank and empty as not', () => {
    expect(isFilled(false)).toBe(true);
    expect(isFilled(0)).toBe(true);
    expect(isFilled('  ')).toBe(false);
    expect(isFilled([])).toBe(false);
    expect(isFilled(null)).toBe(false);
    expect(isFilled(undefined)).toBe(false);
  });
});

describe('field codec', () => {
  const rate = col('loan', 'personal_loan', 'loan.minRateBps');

  it('refuses 0 where it would read as "no requirement", and accepts blank as "not published"', () => {
    expect(parseInput(rate, 0)).toMatchObject({ ok: false });
    expect(parseInput(rate, '0')).toMatchObject({ ok: false });
    expect(parseInput(rate, '')).toEqual({ ok: true, value: null });
    expect(parseInput(rate, null)).toEqual({ ok: true, value: null });
  });

  it('accepts 0 on fields where it is a real published value', () => {
    const copay = col('insurance', 'health_insurance', 'insurance.copayPercent');
    expect(parseInput(copay, 0)).toEqual({ ok: true, value: 0 });
  });

  it('parses whole numbers only and tolerates thousands separators', () => {
    expect(parseInput(rate, '1,050')).toEqual({ ok: true, value: 1050 });
    expect(parseInput(rate, '10.5')).toMatchObject({ ok: false });
    expect(parseInput(rate, -5)).toMatchObject({ ok: false });
  });

  it('splits lists on newlines, never commas (prose contains commas)', () => {
    const benefits = col('loan', 'personal_loan', 'product.benefits');
    expect(parseInput(benefits, 'Fast, simple approval\nNo collateral')).toEqual({
      ok: true,
      value: ['Fast, simple approval', 'No collateral'],
    });
  });

  it('round-trips FAQs as "question | answer" lines', () => {
    const faqs = col('loan', 'personal_loan', 'product.faqs');
    const parsed = parseInput(
      faqs,
      'What is APR? | The yearly cost.\nCan I prepay? | Yes, after 6 months.',
    );
    expect(parsed).toEqual({
      ok: true,
      value: [
        { q: 'What is APR?', a: 'The yearly cost.' },
        { q: 'Can I prepay?', a: 'Yes, after 6 months.' },
      ],
    });
    if (parsed.ok)
      expect(formatValue(faqs, parsed.value)).toContain('What is APR? | The yearly cost.');
    expect(parseInput(faqs, 'no separator here')).toMatchObject({ ok: false });
  });

  it('rejects non-http URLs', () => {
    const url = col('loan', 'personal_loan', 'loan.kfsUrl');
    expect(parseInput(url, 'javascript:alert(1)')).toMatchObject({ ok: false });
    expect(parseInput(url, 'https://bank.example/kfs.pdf')).toMatchObject({ ok: true });
  });
});

describe('scoreProduct', () => {
  it('scores only what the public reads, and is 100 when everything scored is filled', () => {
    const cols = columnsFor('loan', 'personal_loan');
    const empty = scoreProduct(cols, loanProduct({ categoryDetails: {} }));
    expect(empty.total).toBe(cols.filter((c) => c.publicRead).length);
    expect(empty.pct).toBeLessThan(40);
    // a column nobody reads is listed but never counted
    expect(empty.rows.filter((r) => !r.scored).length).toBe(
      cols.filter((c) => !c.publicRead).length,
    );
  });

  it('rises when a field is filled', () => {
    const cols = columnsFor('loan', 'personal_loan');
    const a = scoreProduct(cols, loanProduct({ categoryDetails: {}, minRateBps: null }));
    const b = scoreProduct(cols, loanProduct({ categoryDetails: {}, minRateBps: 1050 }));
    expect(b.filled).toBe(a.filled + 1);
  });

  it('averages products equally', () => {
    expect(catalogueAverage([{ pct: 100 }, { pct: 0 }])).toBe(50);
    expect(catalogueAverage([])).toBe(0);
  });
});

describe('data audit', () => {
  it('flags a minimum above its maximum', () => {
    const p = loanProduct({ categoryDetails: {}, minRateBps: 2000, maxRateBps: 1000 });
    expect(contradictions(p)).toHaveLength(1);
    expect(auditProduct(p).some((f) => f.rule === 'contradiction')).toBe(true);
  });

  it('flags a rate outside the sane band (a unit slip)', () => {
    const p = loanProduct({ categoryDetails: {}, minRateBps: 10, maxRateBps: 1000 });
    expect(auditProduct(p).some((f) => f.rule === 'rate_out_of_band')).toBe(true);
  });

  it('flags a stored 0 on an eligibility field, not on a nil charge', () => {
    const bad = auditProduct(loanProduct({ categoryDetails: {}, minCreditScore: 0 }));
    expect(bad.some((f) => f.rule === 'zero_as_unknown')).toBe(true);
    const ok = auditProduct(loanProduct({ categoryDetails: {}, foreclosureChargeBps: 0 }));
    expect(ok.some((f) => f.rule === 'zero_as_unknown')).toBe(false);
  });

  it('flags a regulated figure with no source, and clears it once a URL is recorded', () => {
    const unsourced = auditProduct(loanProduct({ categoryDetails: {}, minRateBps: 1050 }));
    expect(
      unsourced.some((f) => f.rule === 'unsourced_figure' && f.fieldKey === 'loan.minRateBps'),
    ).toBe(true);
    const sourced = auditProduct(
      loanProduct(
        { categoryDetails: {}, minRateBps: 1050 },
        { fieldSources: { 'fees:minRateBps': { url: 'https://bank.example/rates' } } },
      ),
    );
    expect(
      sourced.some((f) => f.rule === 'unsourced_figure' && f.fieldKey === 'loan.minRateBps'),
    ).toBe(false);
  });

  it('flags a published product that the public list hides', () => {
    const p = loanProduct({ categoryDetails: {} }, { status: 'PUBLISHED', enabled: false });
    expect(auditProduct(p).some((f) => f.rule === 'hidden_but_live')).toBe(true);
  });
});
