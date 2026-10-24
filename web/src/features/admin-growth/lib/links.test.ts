import { describe, expect, it } from 'vitest';
import { canRevokeLink, linkState } from './links';

const NOW = Date.parse('2026-06-01T00:00:00Z');
describe('tracking link state', () => {
  it('revoked wins over expiry', () => expect(linkState({ status: 'REVOKED', expiresAt: '2030-01-01T00:00:00Z' }, NOW)).toBe('REVOKED'));
  it('past expiry is EXPIRED, future or none is ACTIVE', () => {
    expect(linkState({ status: 'ACTIVE', expiresAt: '2026-05-31T00:00:00Z' }, NOW)).toBe('EXPIRED');
    expect(linkState({ status: 'ACTIVE', expiresAt: '2026-07-01T00:00:00Z' }, NOW)).toBe('ACTIVE');
    expect(linkState({ status: 'ACTIVE', expiresAt: null }, NOW)).toBe('ACTIVE');
  });
  it('only stored-ACTIVE links can be revoked', () => {
    expect(canRevokeLink({ status: 'ACTIVE' })).toBe(true);
    expect(canRevokeLink({ status: 'REVOKED' })).toBe(false);
  });
});
