import { describe, expect, it } from 'vitest';
import { campaignAction, cleanUtm, defaultRange, linkState, mergePrefs, payoutGate, rangeError, validateExpiry, validateUtm } from './logic';
import { buildRegisterBody, registerSchema, payoutProfileSchema, changePasswordSchema, contentSchema } from './schemas';

describe('UTM validation', () => {
  it('accepts whitelisted keys with safe values', () => expect(validateUtm({ utm_source: 'aff_abc-1', utm_medium: 'social.post_2' })).toEqual({}));
  it('rejects unknown keys', () => expect(validateUtm({ foo: 'x' }).foo).toBeTruthy());
  it('rejects bad characters and >60 chars', () => {
    expect(validateUtm({ utm_term: 'a b' }).utm_term).toBeTruthy();
    expect(validateUtm({ utm_term: 'a'.repeat(61) }).utm_term).toBeTruthy();
    expect(validateUtm({ utm_term: '<script>' }).utm_term).toBeTruthy();
  });
  it('ignores empty values and cleanUtm drops them', () => {
    expect(validateUtm({ utm_term: '  ' })).toEqual({});
    expect(cleanUtm({ utm_term: ' ', utm_source: ' x ' })).toEqual({ utm_source: 'x' });
  });
});

describe('link expiry', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  it('computes state client-side', () => {
    expect(linkState({ status: 'ACTIVE', expiresAt: null }, now)).toBe('ACTIVE');
    expect(linkState({ status: 'ACTIVE', expiresAt: '2026-05-31T00:00:00Z' }, now)).toBe('EXPIRED');
    expect(linkState({ status: 'ACTIVE', expiresAt: '2026-07-01T00:00:00Z' }, now)).toBe('ACTIVE');
    expect(linkState({ status: 'REVOKED', expiresAt: null }, now)).toBe('REVOKED');
  });
  it('validates against campaign end', () => {
    expect(validateExpiry('', '2026-08-01T00:00:00Z', now)).toBeNull();
    expect(validateExpiry('2026-07-01T10:00', '2026-08-01T00:00:00Z', now)).toBeNull();
    expect(validateExpiry('2026-09-01T10:00', '2026-08-01T00:00:00Z', now)).toMatch(/outlive/);
    expect(validateExpiry('2026-01-01T10:00', '2026-08-01T00:00:00Z', now)).toMatch(/future/);
  });
});

describe('payout gating', () => {
  const ok = { publisherStatus: 'ACTIVE' as const, payableMinor: '250000', profileVerification: 'VERIFIED', payouts: [{ status: 'PAID' }], acknowledged: true };
  it('allows when everything is satisfied and acknowledged', () => expect(payoutGate(ok).canSubmit).toBe(true));
  it('requires acknowledgement', () => { const g = payoutGate({ ...ok, acknowledged: false }); expect(g.canOpen).toBe(true); expect(g.canSubmit).toBe(false); });
  it('blocks zero/negative balance, unverified profile, open payout, inactive', () => {
    expect(payoutGate({ ...ok, payableMinor: '0' }).canOpen).toBe(false);
    expect(payoutGate({ ...ok, payableMinor: '-500' }).canOpen).toBe(false);
    expect(payoutGate({ ...ok, profileVerification: 'UNVERIFIED' }).canOpen).toBe(false);
    expect(payoutGate({ ...ok, profileVerification: null }).blockers[0]).toMatch(/Add your payout/);
    expect(payoutGate({ ...ok, payouts: [{ status: 'PROCESSING' }] }).canOpen).toBe(false);
    expect(payoutGate({ ...ok, publisherStatus: 'SUSPENDED' }).canOpen).toBe(false);
  });
});

describe('misc', () => {
  it('default-merges notification prefs to enabled', () => {
    const m = mergePrefs([{ channel: 'SMS', category: 'MARKETING', enabled: false }]);
    expect(m['SMS:MARKETING']).toBe(false); expect(m['EMAIL:MARKETING']).toBe(true); expect(Object.keys(m)).toHaveLength(6);
  });
  it('campaign actions follow participation rules', () => {
    expect(campaignAction({ myParticipation: null }, true).kind).toBe('apply');
    expect(campaignAction({ myParticipation: { id: 'x', status: 'INVITED' } }, true).kind).toBe('accept');
    expect(campaignAction({ myParticipation: { id: 'x', status: 'APPLIED' } }, true).kind).toBe('none');
    expect(campaignAction({ myParticipation: { id: 'x', status: 'REJECTED' } }, true).kind).toBe('none');
    expect(campaignAction({ myParticipation: null }, false).kind).toBe('none');
  });
  it('range validation', () => {
    const d = defaultRange(new Date('2026-06-30T12:00:00Z'));
    expect(d).toEqual({ from: '2026-06-01', to: '2026-06-30' });
    expect(rangeError('2026-06-10', '2026-06-01')).toBeTruthy();
    expect(rangeError('2024-01-01', '2026-01-01')).toMatch(/366/);
    expect(rangeError('2026-06-01', '2026-06-30')).toBeNull();
  });
});

describe('registration schema', () => {
  const base = { type: 'AFFILIATE' as const, email: 'a@b.co', password: 'Abcdefghij1k', displayName: 'Asha', legalName: '', phone: '+91 98765 43210', orgType: '', website: '', contentCategory: '', trafficSources: 'blog, seo', promoMethods: '', socialProfiles: [], acceptTerms: true };
  it('accepts a valid affiliate', () => expect(registerSchema.safeParse(base).success).toBe(true));
  it('enforces password policy', () => {
    for (const p of ['short1A', 'alllowercase123', 'ALLUPPERCASE123', 'NoDigitsHereAtAll', 'A1' + 'a'.repeat(130)]) expect(registerSchema.safeParse({ ...base, password: p }).success).toBe(false);
  });
  it('requires terms', () => expect(registerSchema.safeParse({ ...base, acceptTerms: false }).success).toBe(false));
  it('influencer needs a social profile with https URL', () => {
    expect(registerSchema.safeParse({ ...base, type: 'INFLUENCER' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, type: 'INFLUENCER', socialProfiles: [{ platform: 'Instagram', url: 'http://x.com/a', followers: '' }] }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, type: 'INFLUENCER', socialProfiles: [{ platform: 'Instagram', url: 'https://instagram.com/a', followers: '1200' }] }).success).toBe(true);
  });
  it('builds a body omitting empties and sending terms version', () => {
    const b = buildRegisterBody(base, '2026-01');
    expect(b).toMatchObject({ termsVersion: '2026-01', acceptTerms: true, trafficSources: ['blog', 'seo'] });
    expect('legalName' in b).toBe(false); expect('socialProfiles' in b).toBe(false);
  });
});

describe('other schemas', () => {
  it('payout profile', () => {
    const b = { method: 'BANK' as const, beneficiaryName: 'Asha', account: '123456789', ifsc: 'HDFC0001234', upi: '', panLast4: '', password: 'x' };
    expect(payoutProfileSchema.safeParse(b).success).toBe(true);
    expect(payoutProfileSchema.safeParse({ ...b, account: '12' }).success).toBe(false);
    expect(payoutProfileSchema.safeParse({ ...b, method: 'UPI', upi: 'asha@okhdfc' }).success).toBe(true);
    expect(payoutProfileSchema.safeParse({ ...b, method: 'UPI', upi: 'bad' }).success).toBe(false);
  });
  it('change password must differ', () => expect(changePasswordSchema.safeParse({ currentPassword: 'Abcdefghij1k', newPassword: 'Abcdefghij1k', confirm: 'Abcdefghij1k' }).success).toBe(false));
  it('content requires disclosure', () => expect(contentSchema.safeParse({ participationId: 'p', kind: 'POST', contentRef: 'https://x', disclosureIncluded: false }).success).toBe(false));
});
