import { describe, expect, it } from 'vitest';
import { bpsToPercentText, intOrNull, paiseToRupeeText, percentToBps, rupeesToPaiseInt } from './convert';
import { fromFormValue, missingRequiredFields, toFormValue } from './field-form';
import { buildProductPayload, emptyFee, emptyProductForm, emptyRider, emptySlab } from './product-form';
import type { CategoryFieldSchema, FieldDef } from './types';

describe('converters', () => {
  it('rupees to paise without float error', () => {
    expect(rupeesToPaiseInt('50000')).toBe(5_000_000);
    expect(rupeesToPaiseInt('1,50,000.50')).toBe(15_000_050);
    expect(rupeesToPaiseInt('0.1')).toBe(10);
    expect(rupeesToPaiseInt('19.99')).toBe(1999);
    expect(rupeesToPaiseInt('')).toBeNull();
    expect(rupeesToPaiseInt('1.234')).toBeNaN();
    expect(rupeesToPaiseInt('-5')).toBeNaN();
    expect(rupeesToPaiseInt('abc')).toBeNaN();
  });
  it('percent to bps', () => {
    expect(percentToBps('10.5')).toBe(1050);
    expect(percentToBps('24')).toBe(2400);
    expect(percentToBps('0.05')).toBe(5);
    expect(percentToBps('')).toBeNull();
    expect(percentToBps('1.999')).toBeNaN();
  });
  it('round trips display values', () => {
    expect(paiseToRupeeText('500000000')).toBe('5000000');
    expect(paiseToRupeeText('15000050')).toBe('150000.50');
    expect(paiseToRupeeText(null)).toBe('');
    expect(bpsToPercentText(1050)).toBe('10.5');
    expect(bpsToPercentText(2400)).toBe('24');
    expect(bpsToPercentText(5)).toBe('0.05');
  });
  it('integers', () => { expect(intOrNull('12')).toBe(12); expect(intOrNull(' ')).toBeNull(); expect(intOrNull('1.5')).toBeNaN(); });
});

const F = (key: string, label: string, type: FieldDef['type'], extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, ...extra });
const schema: CategoryFieldSchema = {
  categoryKey: 'home_loan', vertical: 'LOAN', schemaKey: 'home', defaultType: 'HOME',
  sections: [
    { key: 'amount_rate', label: 'Amount and rate', target: 'loan', fields: [F('loanType', 'Loan type code', 'text', { required: true }), F('minAmountMinor', 'Minimum amount', 'money'), F('maxAmountMinor', 'Maximum amount', 'money'), F('minRateBps', 'Rate from', 'percent'), F('maxRateBps', 'Rate to', 'percent'),
      F('minTenureMonths', 'Min tenure', 'int', { min: 1, max: 480 }), F('employmentTypes', 'Employment', 'list', { options: [{ value: 'SALARIED', label: 'Salaried' }, { value: 'SELF_EMPLOYED', label: 'Self-employed' }] }), F('kfsUrl', 'KFS', 'url')] },
    { key: 'category_details', label: 'Home', target: 'categoryDetails', fields: [F('propertyTypes', 'Property types', 'list', { required: true, options: [{ value: 'READY', label: 'Ready' }] }), F('ltvUpTo30LBps', 'LTV', 'percent')] },
  ],
};

describe('buildProductPayload', () => {
  it('sends a full loan block in paise/bps, ints and option lists, with typed category details', () => {
    const f = emptyProductForm(); f.name = 'Test loan'; f.categoryId = 'c'; f.partnerId = 'p';
    f.core = { loanType: 'HOME', minAmountMinor: '50000', maxAmountMinor: '5,00,000', minRateBps: '10.5', maxRateBps: '24', minTenureMonths: '12', employmentTypes: ['SALARIED', 'SELF_EMPLOYED'], kfsUrl: '' };
    f.details = { propertyTypes: ['READY'], ltvUpTo30LBps: '90' };
    const { payload, errors } = buildProductPayload(f, 'LOAN', 'create', schema);
    expect(errors).toEqual({});
    expect(payload.loan).toMatchObject({ loanType: 'HOME', minAmountMinor: 5_000_000, maxAmountMinor: 50_000_000, minRateBps: 1050, maxRateBps: 2400, minTenureMonths: 12, employmentTypes: ['SALARIED', 'SELF_EMPLOYED'], categoryDetails: { propertyTypes: ['READY'], ltvUpTo30LBps: 9000 } });
    expect(payload.loan).not.toHaveProperty('kfsUrl'); // blank means not supplied, never an empty string
    expect(payload.insurance).toBeUndefined();
    expect(payload.categoryId).toBe('c');
    expect(payload.fees).toEqual([]); expect(payload.rateSlabs).toEqual([]);
  });
  it('update omits category/partner and flags errors by path', () => {
    const f = emptyProductForm(); f.name = 'Test loan'; f.core = { loanType: 'P', minRateBps: '30', maxRateBps: '20', kfsUrl: 'http://x.test' }; f.partnerApplyUrl = 'http://x.test';
    const { payload, errors } = buildProductPayload(f, 'LOAN', 'update', schema);
    expect(payload.categoryId).toBeUndefined();
    expect(errors['core.loanType']).toBeDefined(); expect(errors['core.maxRateBps']).toBeDefined(); expect(errors['core.kfsUrl']).toBeDefined(); expect(errors.partnerApplyUrl).toBeDefined();
  });
  it('builds fee rows (percent with bounds, flat, nil) and rejects incomplete or inverted ones', () => {
    const f = emptyProductForm(); f.name = 'Test loan'; f.core = { loanType: 'HOME' };
    f.fees = [
      { ...emptyFee(), label: 'Processing fee', percent: '0.5', min: '10000', max: '50000' },
      { ...emptyFee(), kind: 'DOCUMENTATION', label: 'Documentation', mode: 'flat', flat: '999', gst: false },
      { ...emptyFee(), kind: 'PREPAYMENT', label: 'Prepayment', percent: '0' },
    ];
    const ok = buildProductPayload(f, 'LOAN', 'update', schema);
    expect(ok.errors).toEqual({});
    expect(ok.payload.fees).toEqual([
      { kind: 'PROCESSING', label: 'Processing fee', gstApplicable: true, platformFee: false, sortOrder: 0, percentBps: 50, minMinor: 1_000_000, maxMinor: 5_000_000 },
      { kind: 'DOCUMENTATION', label: 'Documentation', gstApplicable: false, platformFee: false, sortOrder: 1, flatMinor: 99_900 },
      { kind: 'PREPAYMENT', label: 'Prepayment', gstApplicable: true, platformFee: false, sortOrder: 2, percentBps: 0 },
    ]);
    f.fees = [{ ...emptyFee(), label: 'Bad', percent: '' }, { ...emptyFee(), label: 'Inverted', percent: '1', min: '500', max: '100' }, { ...emptyFee(), label: 'x', mode: 'flat', flat: '' }];
    const bad = buildProductPayload(f, 'LOAN', 'update', schema).errors;
    expect(bad['fees.0.percent']).toBeDefined(); expect(bad['fees.1.max']).toBeDefined(); expect(bad['fees.2.label']).toBeDefined(); expect(bad['fees.2.flat']).toBeDefined();
  });
  it('builds rate slab rows with versioned dates and validates ranges', () => {
    const f = emptyProductForm(); f.name = 'Test loan'; f.core = { loanType: 'HOME' };
    f.slabs = [{ ...emptySlab(), effectiveFrom: '2026-01-01', minScore: '750', maxScore: '900', rate: '8.5', fee: '0.5', minIncome: '50000', employerCategory: 'CAT_A' }];
    const ok = buildProductPayload(f, 'LOAN', 'update', schema);
    expect(ok.errors).toEqual({});
    expect(ok.payload.rateSlabs).toEqual([{ effectiveFrom: '2026-01-01T00:00:00.000Z', minScore: 750, maxScore: 900, minIncomeMinor: 5_000_000, employerCategory: 'CAT_A', rateBps: 850, feeBps: 50 }]);
    f.slabs = [{ ...emptySlab(), effectiveFrom: '', rate: '' }, { ...emptySlab(), effectiveFrom: '2026-02-01', effectiveTo: '2026-01-01', rate: '9', minScore: '800', maxScore: '700' }];
    const bad = buildProductPayload(f, 'LOAN', 'update', schema).errors;
    expect(bad['slabs.0.effectiveFrom']).toBeDefined(); expect(bad['slabs.0.rate']).toBeDefined(); expect(bad['slabs.1.effectiveTo']).toBeDefined(); expect(bad['slabs.1.maxScore']).toBeDefined();
  });
  it('insurance: riders get a derived key, a CSR needs year and source', () => {
    const ins: CategoryFieldSchema = { categoryKey: 'health_insurance', vertical: 'INSURANCE', schemaKey: 'health', defaultType: 'HEALTH', sections: [{ key: 'cover_terms', label: 'Cover', target: 'insurance', fields: [F('policyType', 'Policy type code', 'text', { required: true }), F('claimSettlementRatioBps', 'CSR', 'percent'), F('csrYear', 'CSR year', 'int', { min: 2000, max: 2100 }), F('csrSource', 'CSR source', 'text'), F('addOns', 'Add-ons', 'list')] }] };
    const f = emptyProductForm(); f.name = 'Health plan'; f.core = { policyType: 'HEALTH', claimSettlementRatioBps: '98.5', csrYear: '', csrSource: '', addOns: 'Zero waiting period\nOPD care' };
    f.riders = [{ ...emptyRider(), label: 'Critical illness rider' }];
    const r = buildProductPayload(f, 'INSURANCE', 'update', ins);
    expect(r.errors['core.claimSettlementRatioBps']).toMatch(/year and source/);
    expect(r.payload.riders).toEqual([{ key: 'critical_illness_rider', label: 'Critical illness rider', optional: true, sortOrder: 0 }]);
    f.core = { ...f.core, csrYear: '2024', csrSource: 'IRDAI annual report' };
    const ok = buildProductPayload(f, 'INSURANCE', 'update', ins);
    expect(ok.errors).toEqual({});
    expect(ok.payload.insurance).toMatchObject({ policyType: 'HEALTH', claimSettlementRatioBps: 9850, csrYear: 2024, csrSource: 'IRDAI annual report', addOns: [{ label: 'Zero waiting period' }, { label: 'OPD care' }] });
    expect(ok.payload.fees).toBeUndefined();
  });
});

describe('field-form conversions', () => {
  it('round-trips money, percent, bool and lists between API values and input text', () => {
    expect(toFormValue(F('m', 'M', 'money'), '5000000')).toBe('50000');
    expect(toFormValue(F('p', 'P', 'percent'), 850)).toBe('8.5');
    expect(toFormValue(F('b', 'B', 'bool'), false)).toBe('false');
    expect(toFormValue(F('b', 'B', 'bool'), null)).toBe('');
    expect(toFormValue(F('l', 'L', 'list'), ['a', 'b'])).toBe('a\nb');
    expect(toFormValue(F('l', 'L', 'list', { options: [{ value: 'a', label: 'A' }] }), ['a'])).toEqual(['a']);
    const e: Record<string, string> = {};
    expect(fromFormValue(F('b', 'B', 'bool'), 'false', e, 'x')).toBe(false);
    expect(fromFormValue(F('b', 'B', 'bool'), '', e, 'x')).toBeUndefined();
    expect(fromFormValue(F('i', 'Tenure', 'int', { min: 1, max: 10 }), '11', e, 'i')).toBeUndefined();
    expect(e.i).toMatch(/between 1 and 10/);
  });
  it('lists the required category fields that are empty', () => {
    expect(missingRequiredFields(schema, { loanType: 'HOME' }, {})).toEqual(['Property types']);
    expect(missingRequiredFields(schema, { loanType: 'HOME' }, { propertyTypes: ['READY'] })).toEqual([]);
  });
});
