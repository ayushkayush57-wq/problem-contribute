import { describe, expect, it } from 'vitest';
import { campaignReadiness, isBatchSelectable, isUnknownOutcome, legalCampaignActions, legalPayoutActions, legalPublisherActions, canEditVerifications } from './transitions';

describe('publisher transitions', () => {
  it('follows the state machine', () => {
    expect(legalPublisherActions('VERIFICATION_PENDING')).toEqual(['start-review', 'reject']);
    expect(legalPublisherActions('UNDER_REVIEW')).toEqual(['approve', 'reject']);
    expect(legalPublisherActions('APPROVED')).toEqual(['activate', 'suspend', 'terminate']);
    expect(legalPublisherActions('ACTIVE')).toEqual(['suspend', 'terminate']);
    expect(legalPublisherActions('SUSPENDED')).toEqual(['activate', 'terminate']);
    expect(legalPublisherActions('REJECTED')).toEqual([]); expect(legalPublisherActions('TERMINATED')).toEqual([]);
  });
  it('blocks verification edits when closed', () => { expect(canEditVerifications('TERMINATED')).toBe(false); expect(canEditVerifications('ACTIVE')).toBe(true); });
});
describe('campaign transitions', () => {
  it('follows the state machine', () => {
    expect(legalCampaignActions('DRAFT')).toEqual(['submit', 'cancel']);
    expect(legalCampaignActions('PENDING_APPROVAL')).toEqual(['approve', 'send-back', 'cancel']);
    expect(legalCampaignActions('ACTIVE')).toEqual(['pause', 'cancel']);
    expect(legalCampaignActions('PAUSED')).toEqual(['resume', 'cancel']);
    expect(legalCampaignActions('COMPLETED')).toEqual(['archive']); expect(legalCampaignActions('ARCHIVED')).toEqual([]);
  });
  it('reports readiness problems and budget warnings', () => {
    const c = { complianceNotes: null, startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-02-01T00:00:00Z', budgetMinor: '1000', committedMinor: '1000' };
    const r = campaignReadiness(c, { products: 0, landingPages: 0 }, new Date('2026-06-01'));
    expect(r.problems).toHaveLength(4); expect(r.warnings[0]).toMatch(/exhausted/);
    const ok = campaignReadiness({ ...c, complianceNotes: 'x', endsAt: '2027-01-01T00:00:00Z', committedMinor: '100' }, { products: 1, landingPages: 1 }, new Date('2026-06-01'));
    expect(ok).toEqual({ problems: [], warnings: [] });
  });
});
describe('payout transitions', () => {
  it('follows the state machine', () => {
    expect(legalPayoutActions('REQUESTED')).toEqual(['review', 'reject']);
    expect(legalPayoutActions('UNDER_REVIEW')).toEqual(['approve', 'reject']);
    expect(legalPayoutActions('APPROVED')).toEqual(['reject']);
    expect(legalPayoutActions('PROCESSING')).toEqual(['retry-dispatch']);
    expect(legalPayoutActions('PAID')).toEqual([]);
    expect(isBatchSelectable('APPROVED')).toBe(true); expect(isBatchSelectable('UNDER_REVIEW')).toBe(false);
  });
  it('flags unknown dispatch outcome', () => { expect(isUnknownOutcome({ ok: true })).toBe(true); expect(isUnknownOutcome({ ok: true, providerRef: 'x' })).toBe(false); expect(isUnknownOutcome({ ok: false })).toBe(false); });
});
