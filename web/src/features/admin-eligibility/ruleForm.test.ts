import { describe, expect, it } from 'vitest';
import { formToRule, RULE_FIELDS, ruleToForm, summarizeRule } from './ruleForm';

describe('rule form model', () => {
  it('turns answers into the rule document in paise/bps and omits blanks', () => {
    const { rule, errors } = formToRule({
      'age.min': '21', 'age.max': '60', 'income.minMonthlyNetMinor': '25,000', 'income.byCityTierMinor.T1': '40000',
      'employment.types': 'SALARIED, SELF_EMPLOYED', 'employment.employerCategories': 'GOVT, MNC, GOVT', 'obligations.foirBps': '55',
      'credit.required': 'true', 'property.maxLtvBps': '75', notes: '  strict  ',
    });
    expect(errors).toEqual({});
    expect(rule).toEqual({
      schemaVersion: 1,
      age: { min: 21, max: 60 },
      income: { minMonthlyNetMinor: 2500000, byCityTierMinor: { T1: 4000000 } },
      employment: { types: ['SALARIED', 'SELF_EMPLOYED'], employerCategories: ['GOVT', 'MNC'] },
      credit: { required: true },
      obligations: { foirBps: 5500 },
      property: { maxLtvBps: 7500 },
      notes: 'strict',
    });
  });
  it('reports field errors instead of guessing', () => {
    const { errors, rule } = formToRule({ 'age.min': '17', 'age.max': 'x', 'income.minMonthlyNetMinor': 'lots', 'obligations.foirBps': '99' });
    expect(Object.keys(errors).sort()).toEqual(['age.max', 'age.min', 'income.minMonthlyNetMinor', 'obligations.foirBps']);
    expect(rule).toEqual({ schemaVersion: 1 });
  });
  it('round-trips every field', () => {
    const doc = {
      schemaVersion: 1,
      age: { min: 21, max: 58, maxAtMaturity: 65 },
      income: { minMonthlyNetMinor: 3000000, byCityTierMinor: { T1: 5000000, T2: 4000000, T3: 3000000 }, minAnnualTurnoverMinor: 1200000000, minAnnualProfitMinor: 120000000, nearMissBps: 500 },
      employment: { types: ['SALARIED'], employerCategories: ['GOVT'], minWorkExperienceMonths: 12, minBusinessVintageMonths: 24 },
      location: { cityTiers: ['T1', 'T2'], cities: ['Pune'], states: ['KARNATAKA'], pincodePrefixes: ['560'], excludedPincodePrefixes: ['5600'] },
      credit: { minScore: 700, minScoreBand: '700-749', required: true },
      obligations: { foirBps: 5000 },
      property: { maxLtvBps: 7500, minValueMinor: 500000000, propertyTypes: ['RESIDENTIAL'] },
      loan: { minAmountMinor: 5000000, maxAmountMinor: 250000000, minTenureMonths: 12, maxTenureMonths: 60 },
      segments: { requireAny: ['WOMEN'], exclude: ['GOVT_EMPLOYEE'] },
      notes: 'n',
    };
    const back = formToRule(ruleToForm(doc));
    expect(back.errors).toEqual({});
    expect(back.rule).toEqual(doc);
    expect(RULE_FIELDS.every((f) => ruleToForm(doc)[f.path] !== undefined)).toBe(true);
  });
  it('summarises a rule for the list', () => {
    expect(summarizeRule({ schemaVersion: 1 })).toBe('No restrictions');
    expect(summarizeRule({ schemaVersion: 1, age: { min: 21, max: 60 }, income: { minMonthlyNetMinor: 2500000 }, obligations: { foirBps: 5500 } })).toBe('age 21–60; income ≥ ₹25,000; FOIR 55%');
  });
});
