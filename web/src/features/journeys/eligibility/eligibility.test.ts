import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATEGORIES, CATEGORY_BY_SLUG, slugForCategoryKey, stepsFor, type Values } from './config';
import { clearForm, loadForm, saveForm } from './draftStore';
import { ageOn, formatRupees, inWords, isValidPan, isValidPincode, parseRupees } from './inputs';
import { affordabilityView, amountText, aprText, COMPARE_ROWS, MAX_COMPARE, rateText, tenureText, toggleCompare } from './present';
import { fieldValue, toProfile, validateStep, visible } from './schema';
import type { Offer } from './types';

describe('Indian input helpers', () => {
  it('parses lakh, crore, k and grouped numbers', () => {
    expect(parseRupees('5,00,000')).toBe(500000);
    expect(parseRupees('5 lakh')).toBe(500000);
    expect(parseRupees('7.5L')).toBe(750000);
    expect(parseRupees('2.5 cr')).toBe(25000000);
    expect(parseRupees('₹ 50k')).toBe(50000);
    expect(parseRupees('Rs. 1,25,000')).toBe(125000);
    expect(parseRupees('0')).toBe(0);
  });
  it('rejects nonsense and negatives', () => {
    for (const bad of ['', 'abc', '5 lakhh', '-5', '5..2', '1e6', '5 5']) expect(parseRupees(bad)).toBeNull();
  });
  it('formats with lakh grouping and words', () => {
    expect(formatRupees(500000)).toBe('₹5,00,000');
    expect(formatRupees(12345678)).toBe('₹1,23,45,678');
    expect(inWords(500000)).toBe('5 lakh');
    expect(inWords(12500000)).toBe('1.25 crore');
    expect(inWords(500)).toBe('');
  });
  it('validates pincode and PAN format', () => {
    expect(isValidPincode('560001')).toBe(true);
    for (const bad of ['56001', '056001', '5600011', 'abcdef', '']) expect(isValidPincode(bad)).toBe(false);
    expect(isValidPan('abcde1234f')).toBe(true);
    expect(isValidPan('ABCDE12345')).toBe(false);
  });
  it('computes age on a date, rejecting impossible dates', () => {
    const today = new Date('2026-11-07T00:00:00Z');
    expect(ageOn('1990-11-07', today)).toBe(36);
    expect(ageOn('1990-11-08', today)).toBe(35);
    expect(ageOn('2026-02-30', today)).toBeNull();
    expect(ageOn('x', today)).toBeNull();
  });
});

const personal = CATEGORY_BY_SLUG.get('personal')!;
const base: Values = {
  amount: '5 lakh', tenureMonths: '36', name: 'Asha Verma', dob: '1990-05-10', pincode: '560001', city: 'Bengaluru',
  employmentType: 'SALARIED', netMonthlyIncome: '80,000', existingEmi: '0', workExperienceYears: '4', creditScore: '',
};

describe('declarative config', () => {
  it('has every category of PRD 7.3 with unique slugs and backend keys', () => {
    expect(CATEGORIES.map((c) => c.slug).sort()).toEqual(['balance-transfer', 'business', 'car', 'credit-card', 'education', 'gold', 'home', 'lap', 'personal', 'two-wheeler']);
    expect(new Set(CATEGORIES.map((c) => c.key)).size).toBe(CATEGORIES.length);
    expect(slugForCategoryKey('home_loan')).toBe('home');
    expect(slugForCategoryKey('nope')).toBeUndefined();
  });
  it('every field has a unique name per category, an API destination, and select/radio fields have options', () => {
    for (const c of CATEGORIES) {
      const fields = stepsFor(c).flatMap((s) => s.fields);
      expect(new Set(fields.map((f) => f.name)).size).toBe(fields.length);
      for (const f of fields) {
        expect(f.to).toBeTruthy();
        if (f.kind === 'radio' || f.kind === 'select') expect(f.options?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });
  it('no category asks for PAN, Aadhaar or a mobile number', () => {
    for (const c of CATEGORIES)
      for (const f of stepsFor(c).flatMap((s) => s.fields)) expect(`${f.name} ${f.label} ${f.to}`.toLowerCase()).not.toMatch(/\bpan\b|aadhaar|aadhar|mobile|phone/);
  });
  it('progressive disclosure: self-employed fields only for self-employed', () => {
    const work = stepsFor(personal).find((s) => s.id === 'work')!;
    const f = (n: string) => work.fields.find((x) => x.name === n)!;
    expect(visible(f('netMonthlyIncome'), { employmentType: 'SALARIED' })).toBe(true);
    expect(visible(f('annualTurnover'), { employmentType: 'SALARIED' })).toBe(false);
    expect(visible(f('annualTurnover'), { employmentType: 'SELF_EMPLOYED_BUSINESS' })).toBe(true);
    expect(visible(f('netMonthlyIncome'), { employmentType: 'SELF_EMPLOYED_BUSINESS' })).toBe(false);
  });
  it('balance transfer takes the amount from the outstanding principal and has no tenure/purpose question', () => {
    const bt = CATEGORY_BY_SLUG.get('balance-transfer')!;
    expect(stepsFor(bt).flatMap((s) => s.fields).some((f) => f.name === 'tenureMonths')).toBe(false);
    const p = toProfile(bt, { ...base, currentLender: 'X Bank', outstanding: '12 lakh', currentRate: '10.5', remainingYears: '10' });
    expect(p).toMatchObject({ categoryKey: 'balance_transfer', amountMinor: 120000000, currentOutstandingMinor: 120000000, currentRateBps: 1050, remainingTenureMonths: 120 });
  });
});

describe('validation and payload', () => {
  const steps = stepsFor(personal);
  it('requires the right fields and reports readable messages', () => {
    const e = validateStep(steps[1]!, {});
    expect(Object.keys(e).sort()).toEqual(['city', 'dob', 'name', 'pincode']);
    expect(e.pincode).toBe('Pincode is required');
    expect(validateStep(steps[1]!, { name: 'A', dob: '2015-01-01', pincode: '12345', city: 'X' }, new Date('2026-11-07')).dob).toBe('You must be at least 18 years old');
    expect(validateStep(steps[1]!, { name: 'Asha', dob: '1990-05-10', pincode: '12345', city: 'Pune' }).pincode).toBe('Enter a 6-digit pincode');
  });
  it('money fields accept lakh text and reject garbage with a hint', () => {
    expect(validateStep(steps[0]!, { amount: 'lots' }).amount).toContain('5,00,000 or 5 lakh');
    expect(validateStep(steps[0]!, { amount: '500' }).amount).toContain('Minimum');
    expect(validateStep(steps[0]!, { amount: '5 lakh' })).toEqual({});
  });
  it('hidden fields are not validated', () => {
    const work = steps.find((s) => s.id === 'work')!;
    expect(validateStep(work, { employmentType: 'SALARIED', netMonthlyIncome: '80000', existingEmi: '0' })).toEqual({});
    expect(validateStep(work, { employmentType: 'SELF_EMPLOYED_BUSINESS', existingEmi: '0' }).businessVintageYears).toBeTruthy();
  });
  it('builds the exact API payload in paise and months, omitting blanks', () => {
    const p = toProfile(personal, base);
    expect(p).toEqual({
      categoryKey: 'personal_loan', amountMinor: 50000000, tenureMonths: 36, name: 'Asha Verma', dob: '1990-05-10', pincode: '560001', city: 'Bengaluru',
      employmentType: 'SALARIED', netMonthlyIncomeMinor: 8000000, existingEmiMinor: 0, workExperienceMonths: 48,
    });
    expect(JSON.stringify(p)).not.toMatch(/pan|aadhaar|phone/i);
  });
  it('category answers that do not drive the engine go under details, booleans as booleans', () => {
    const home = CATEGORY_BY_SLUG.get('home')!;
    const p = toProfile(home, { ...base, propertyIdentified: 'YES', propertyType: 'READY_TO_MOVE', propertyValue: '75 lakh', downPayment: '15 lakh', propertyCity: 'Pune', firstTimeBuyer: 'NO' });
    expect(p).toMatchObject({ propertyValueMinor: 750000000, downPaymentMinor: 150000000, propertyType: 'READY_TO_MOVE', details: { propertyIdentified: true, propertyCity: 'Pune', firstHome: false } });
  });
  it('converts years to months and percent to bps', () => {
    const years = stepsFor(personal).flatMap((s) => s.fields).find((f) => f.name === 'workExperienceYears')!;
    expect(fieldValue(years, '2.5')).toBe(30);
    expect(fieldValue({ ...years, kind: 'percent' }, '10.25')).toBe(1025);
    expect(fieldValue(years, '')).toBeUndefined();
  });
});

describe('autosave in sessionStorage', () => {
  afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });
  it('round-trips, expires, and ignores corrupted data', () => {
    expect(saveForm('personal', { values: { name: 'A' }, step: 2 }, 1000)).toBe(true);
    expect(loadForm('personal', 2000)).toMatchObject({ values: { name: 'A' }, step: 2 });
    expect(loadForm('personal', 1000 + 25 * 3_600_000)).toBeNull();
    sessionStorage.setItem('fin_elig_form_v1:home', '{not json');
    expect(loadForm('home')).toBeNull();
    sessionStorage.setItem('fin_elig_form_v1:home', JSON.stringify({ values: { a: 1, b: 'x' }, step: 1, savedAt: Date.now() }));
    expect(loadForm('home')?.values).toEqual({ b: 'x' });
    clearForm('personal');
    expect(loadForm('personal')).toBeNull();
  });
  it('never throws when storage is blocked', () => {
    const boom = () => { throw new DOMException('denied', 'SecurityError'); };
    vi.stubGlobal('sessionStorage', { getItem: boom, setItem: boom, removeItem: boom });
    expect(saveForm('personal', { values: {}, step: 0 })).toBe(false);
    expect(loadForm('personal')).toBeNull();
    expect(() => clearForm('personal')).not.toThrow();
  });
});

const offer = (o: Partial<Offer> = {}): Offer => ({
  offerId: 'o1', productSlug: 'p', productName: 'P', lender: { id: 'l', name: 'L' }, verdict: 'ELIGIBLE', placement: 'ORGANIC', rank: 1, matchScore: 80,
  components: { fit: 100, rate: 80, cost: 70, speed: 60, features: 50 }, sponsored: false, reasons: [],
  amount: { indicativeMinor: '50000000', maxMinor: '90000000', limitedBy: 'REQUESTED' }, rate: { bps: 1050, label: 'STARTING_AT', minBps: 1050, maxBps: 2000, slabId: null },
  tenureMonths: 36, emiMinor: '1625000', aprBps: 1290, totalInterestMinor: '8500000', totalCostMinor: null, totalPayableMinor: '58500000',
  fees: { basis: 'FEE_ROWS', upfrontMinor: '500000', gstMinor: '90000', platformMinor: '0', lines: [] },
  affordability: { emiToIncomeBps: 2031, totalObligationsBps: 2031, level: 'COMFORTABLE', warning: null }, assumptions: [], ruleSource: { source: 'PRODUCT_COLUMNS', version: null },
  speed: { instant: null, tatHours: null }, dataSource: null, lastVerifiedAt: null, ...o,
});

describe('result presentation', () => {
  it('labels rates honestly', () => {
    expect(rateText(offer())).toEqual({ label: 'Rates start at', value: '10.5% a year' });
    expect(rateText(offer({ rate: { bps: 1175, label: 'ESTIMATED', minBps: 1050, maxBps: 2000, slabId: 's' } }))).toEqual({ label: 'Your estimated rate', value: '11.75% a year' });
    expect(rateText(offer({ rate: null }))).toEqual({ label: 'Interest rate', value: 'Not published' });
  });
  it('says "up to" when the amount is capped and "ask the lender" when APR is unknown', () => {
    expect(amountText(offer())).toEqual({ label: 'Indicative amount', value: '₹5,00,000' });
    expect(amountText(offer({ amount: { indicativeMinor: '30000000', maxMinor: '30000000', limitedBy: 'INCOME' } })).label).toBe('You may get up to');
    expect(aprText(offer({ aprBps: null }))).toBe('Ask the lender');
    expect(aprText(offer({ fees: { basis: 'UNKNOWN', upfrontMinor: '0', gstMinor: '0', platformMinor: '0', lines: [] } }))).toContain('excludes fees');
  });
  it('affordability reading', () => {
    expect(affordabilityView(offer()).pct).toBe(20);
    expect(affordabilityView(offer({ affordability: { emiToIncomeBps: 4000, totalObligationsBps: 5600, level: 'HIGH', warning: 'w' } })).text).toContain('over half');
    expect(affordabilityView(offer({ affordability: null })).pct).toBeNull();
  });
  it('tenure text and compare selection cap', () => {
    expect(tenureText(36)).toBe('3 yrs');
    expect(tenureText(18)).toBe('1 yr 6 mo');
    let sel: string[] = [];
    for (const id of ['a', 'b', 'c', 'd']) sel = toggleCompare(sel, id);
    expect(sel).toEqual(['a', 'b', 'c']);
    expect(sel.length).toBe(MAX_COMPARE);
    expect(toggleCompare(sel, 'b')).toEqual(['a', 'c']);
  });
  it('compare rows render every field for an offer', () => {
    for (const r of COMPARE_ROWS) expect(r.get(offer())).toBeTruthy();
  });
});
