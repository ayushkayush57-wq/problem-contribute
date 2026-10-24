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
});
