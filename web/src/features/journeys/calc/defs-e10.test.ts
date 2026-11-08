import { describe, expect, it } from 'vitest';
import { CALCULATORS, calcBySlug, defaultValues, DEFAULT_LIMITS } from './defs';
import { paramsFromValues, valuesFromParams } from './CalculatorPage';

const L = DEFAULT_LIMITS;
const defaults = (slug: string) => { const d = calcBySlug(slug)!; return { d, v: defaultValues(d.fields(L)) }; };

describe('E10 calculator definitions', () => {
  it('registers every calculator once with a group and an API path', () => {
    const slugs = CALCULATORS.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).toEqual(expect.arrayContaining(['prepayment', 'foreclosure', 'loan-comparison', 'home-loan-eligibility', 'tax-benefit', 'debt-consolidation', 'emi-vs-rent', 'step-up-emi', 'health-cover', 'hlv', 'motor-idv', 'gst-fee']));
    for (const c of CALCULATORS) expect(c.path.startsWith('/calculators/')).toBe(true);
  });

  it('every calculator builds a valid body from its default values', () => {
    for (const c of CALCULATORS) {
      const r = c.build(defaultValues(c.fields(L)), L);
      expect(r.errors, c.slug).toEqual({});
      expect(r.body, c.slug).not.toBeNull();
    }
  });

  it('prepayment sends string enum, integer paise and bps', () => {
    const { d, v } = defaults('prepayment');
    const body = d.build({ ...v, principal: 1_000_000, rate: 10, tenure: 120, paid: 24, amount: 200_000, mode: 1, fee: 1 }, L).body!;
    expect(body).toEqual({ principalMinor: 100_000_000, rateBps: 1000, tenureMonths: 120, monthsPaid: 24, prepaymentMinor: 20_000_000, mode: 'REDUCE_EMI', prepaymentFeeBps: 100 });
  });

  it('prepayment and foreclosure require EMIs paid < tenure', () => {
    for (const s of ['prepayment', 'foreclosure']) {
      const { d, v } = defaults(s);
      expect(d.build({ ...v, tenure: 60, paid: 60 }, L).errors.paid).toBeTruthy();
    }
  });

  it('loan comparison nests loans and drops a disabled third loan', () => {
    const { d, v } = defaults('loan-comparison');
    const two = d.build(v, L).body as { loans: unknown[] }; // loan C is off by default
    expect(two.loans).toHaveLength(2);
    const three = d.build({ ...v, c_principal: 1_000_000, c_rate: 10, c_tenure: 60, c_fee: 2, c_other: 0 }, L).body;
    expect(three).toHaveProperty('loans.2.processingFeeBps', 200);
  });

  it('debt consolidation nests debts', () => {
    const { d, v } = defaults('debt-consolidation');
    const body = d.build(v, L).body as { debts: unknown[]; newRateBps: number }; // debts 2 and 3 are off by default
    expect(body.debts).toHaveLength(1);
    expect(body.newRateBps).toBe(1300);
    const all = d.build({ ...v, d2_balance: 200_000, d2_rate: 18, d2_months: 24 }, L).body as { debts: unknown[] };
    expect(all.debts).toHaveLength(2);
  });

  it('EMI vs rent validates down payment and horizon against price and tenure', () => {
    const { d, v } = defaults('emi-vs-rent');
    expect(d.build({ ...v, down: 9_000_000 }, L).errors.down).toBeTruthy();
    expect(d.build({ ...v, tenure: 120, horizon: 15 }, L).errors.horizon).toBeTruthy();
  });

  it('home loan eligibility omits the optional property value', () => {
    const { d, v } = defaults('home-loan-eligibility');
    expect(d.build({ ...v, property: null }, L).body).not.toHaveProperty('propertyValueMinor');
    expect(d.build({ ...v, property: 8_000_000 }, L).body).toHaveProperty('propertyValueMinor', 800_000_000);
  });

  it('HLV needs retirement age above age; select fields reject unknown options', () => {
    const { d, v } = defaults('hlv');
    expect(d.build({ ...v, age: 60, retirementAge: 60 }, L).errors.retirementAge).toBeTruthy();
    const t = defaults('tax-benefit');
    expect(t.d.build({ ...t.v, self: 7 }, L).errors.self).toBeTruthy();
  });
});

describe('share link round trip', () => {
  it('values survive params and unknown/non-numeric params are ignored', () => {
    const { d, v } = defaults('prepayment');
    const fields = d.fields(L);
    const p = paramsFromValues(fields, { ...v, amount: 123_456 });
    const back = valuesFromParams(fields, new URLSearchParams({ ...p, bogus: '1' }));
    expect(back.amount).toBe(123_456);
    expect(valuesFromParams(fields, new URLSearchParams({ rate: 'abc' })).rate).toBe(v.rate);
  });
  it('a switched-off optional section is carried as an empty param', () => {
    const { d, v } = defaults('loan-comparison');
    const fields = d.fields(L);
    const p = paramsFromValues(fields, v); // section C is off by default
    expect(p.c_principal).toBe('');
    expect(valuesFromParams(fields, new URLSearchParams(p)).c_principal).toBeNull();
  });
});
