import { describe, expect, it } from 'vitest';
import { checkReadiness, isReady } from './readiness';

const now = new Date('2026-06-01T00:00:00Z');
const base = { partner: { status: 'APPROVED' }, dataSource: 'rate card', lastVerifiedAt: '2026-05-01T00:00:00Z', disclaimers: ['d'] };
const failing = (items: ReturnType<typeof checkReadiness>) => items.filter((i) => !i.ok).map((i) => i.id);

describe('checkReadiness', () => {
  it('passes a complete loan', () => {
    const r = checkReadiness({ ...base, loan: { maxAmountMinor: '100', minRateBps: null } }, now);
    expect(isReady(r)).toBe(true);
  });
  it('fails each rule independently', () => {
    expect(failing(checkReadiness({ ...base, partner: { status: 'DRAFT' } }, now))).toEqual(['partner']);
    expect(failing(checkReadiness({ ...base, dataSource: ' ' }, now))).toEqual(['dataSource']);
    expect(failing(checkReadiness({ ...base, lastVerifiedAt: null }, now))).toEqual(['fresh']);
    expect(failing(checkReadiness({ ...base, lastVerifiedAt: '2026-01-01T00:00:00Z' }, now))).toEqual(['fresh']);
    expect(failing(checkReadiness({ ...base, disclaimers: [] }, now))).toEqual(['disclaimer']);
    expect(failing(checkReadiness({ ...base, loan: { maxAmountMinor: null, minRateBps: null } }, now))).toEqual(['loan']);
  });
  it('honours the configurable max age', () => {
    expect(failing(checkReadiness({ ...base, lastVerifiedAt: '2026-05-01T00:00:00Z' }, now, 10))).toEqual(['fresh']);
  });
  it('requires insurance exclusions and marks the switch advisory', () => {
    const r = checkReadiness({ ...base, insurance: { exclusions: [] } }, now);
    expect(failing(r)).toEqual(['exclusions']);
    expect(r.find((i) => i.id === 'insSwitch')?.advisory).toBe(true);
  });
  it('requires APR when fees are listed, and KFS or an illustratable rate', () => {
    const loan = { maxAmountMinor: '1', minRateBps: 1000, maxRateBps: 1200, loanType: 'HOME', aprBps: null, kfsUrl: null };
    expect(failing(checkReadiness({ ...base, loan, feeCount: 2 }, now))).toEqual(['apr']);
    expect(failing(checkReadiness({ ...base, loan: { ...loan, aprBps: 1100 }, feeCount: 2 }, now))).toEqual([]);
    expect(failing(checkReadiness({ ...base, loan: { ...loan, minRateBps: null, maxRateBps: null }, feeCount: 0 }, now))).toEqual(['kfs']);
    expect(failing(checkReadiness({ ...base, loan: { ...loan, minRateBps: null, maxRateBps: null, kfsUrl: 'https://x.test/k.pdf' }, feeCount: 0 }, now))).toEqual([]);
    expect(failing(checkReadiness({ ...base, loan: { ...loan, loanType: 'CREDIT_CARD' } }, now))).toEqual(['kfs']);
    expect(failing(checkReadiness({ ...base, loan: { ...loan, rateType: 'FLOATING', benchmark: '' } }, now))).toEqual(['benchmark']);
  });
  it('requires UIN for health/term, CSR source and year, premium source, and required category fields', () => {
    const ins = { exclusions: ['x'], policyType: 'health', uin: '', claimSettlementRatioBps: 9800, csrYear: null, csrSource: null };
    expect(failing(checkReadiness({ ...base, insurance: ins }, now))).toEqual(['uin', 'csr']);
    expect(failing(checkReadiness({ ...base, insurance: { ...ins, policyType: 'TRAVEL', uin: undefined } }, now))).toEqual([]);
    expect(failing(checkReadiness({ ...base, insurance: { exclusions: ['x'], premiumFromMinor: '100000', premiumSource: '', premiumAsOf: null } }, now))).toEqual(['premium']);
    const r = checkReadiness({ ...base, missingRequired: ['Property types financed'] }, now);
    expect(failing(r)).toEqual(['required']);
    expect(r.find((i) => i.id === 'required')?.detail).toMatch(/Property types/);
  });
});
