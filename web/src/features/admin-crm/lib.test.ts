import { describe, expect, it } from 'vitest';
import { ADMIN_NAV } from '@/app/layouts/adminNav';
import { applicationTransitionOptions, leadTransitionOptions, parseSettingResponse, slaState, visibleNav } from './lib';

const table = [
  { from: 'INTERESTED', to: 'PARTNER_SUBMITTED' }, { from: 'INTERESTED', to: 'LOST' }, { from: 'INTERESTED', to: 'FOLLOW_UP_REQUIRED' },
  { from: 'PARTNER_SUBMITTED', to: 'PARTNER_ACCEPTED' }, { from: 'PARTNER_SUBMITTED', to: 'LOST' }, { from: 'NEW', to: 'INTERESTED' },
];
describe('leadTransitionOptions', () => {
  it('only offers table moves, never system-only', () => {
    const o = leadTransitionOptions(table, 'INTERESTED', { canOverride: false });
    expect(o.map((x) => x.to).sort()).toEqual(['FOLLOW_UP_REQUIRED', 'LOST']);
    expect(o.find((x) => x.to === 'LOST')?.needsReason).toBe(true);
  });
  it('hides trusted statuses without override and requires evidence with it', () => {
    expect(leadTransitionOptions(table, 'PARTNER_SUBMITTED', { canOverride: false }).map((x) => x.to)).toEqual(['LOST']);
    const o = leadTransitionOptions(table, 'PARTNER_SUBMITTED', { canOverride: true });
    expect(o.find((x) => x.to === 'PARTNER_ACCEPTED')?.needsEvidence).toBe(true);
  });
  it('offers nothing from unknown/terminal status', () => expect(leadTransitionOptions(table, 'CLOSED', { canOverride: true })).toEqual([]));
});
describe('applicationTransitionOptions', () => {
  it('plain staff get only untrusted moves', () => expect(applicationTransitionOptions('STARTED', { canOverride: false }).map((x) => x.to)).toEqual(['DOCUMENTS_PENDING', 'CANCELLED', 'EXPIRED']));
  it('override adds evidence + rejection reason flags', () => {
    const o = applicationTransitionOptions('UNDER_REVIEW', { canOverride: true });
    expect(o.find((x) => x.to === 'REJECTED')).toMatchObject({ needsEvidence: true, needsRejectionReason: true });
  });
  it('terminal has none', () => expect(applicationTransitionOptions('COMPLETED', { canOverride: true })).toEqual([]));
});
describe('parseSettingResponse', () => {
  it('202 -> pending with approval id', () => expect(parseSettingResponse(202, { data: { applied: false, approvalId: 'abc' } })).toEqual({ kind: 'pending', approvalId: 'abc' }));
  it('200 -> applied', () => expect(parseSettingResponse(200, { data: { applied: true } })).toEqual({ kind: 'applied' }));
});
describe('visibleNav', () => {
  it('hides items lacking permission and empty groups', () => {
    const none = visibleNav(ADMIN_NAV, () => false);
    expect(none.flatMap((g) => g.items).every((i) => !i.perm)).toBe(true);
    const only = visibleNav(ADMIN_NAV, (p) => [p].flat().every((x) => x === 'audit:view'));
    expect(only.flatMap((g) => g.items).map((i) => i.to)).toContain('/admin/audit');
    expect(only.flatMap((g) => g.items).map((i) => i.to)).not.toContain('/admin/users');
  });
});
describe('slaState', () => {
  const now = Date.parse('2026-01-01T10:00:00Z');
  it('classifies', () => {
    expect(slaState({ slaDueAt: null, slaBreachedAt: '2026-01-01T09:00:00Z', firstContactAt: null }, now)).toBe('breached');
    expect(slaState({ slaDueAt: '2026-01-01T10:05:00Z', slaBreachedAt: null, firstContactAt: null }, now)).toBe('at-risk');
    expect(slaState({ slaDueAt: '2026-01-01T12:00:00Z', slaBreachedAt: null, firstContactAt: null }, now)).toBe('ok');
    expect(slaState({ slaDueAt: '2026-01-01T09:00:00Z', slaBreachedAt: null, firstContactAt: '2026-01-01T09:10:00Z' }, now)).toBe('met');
  });
});
