import { beforeEach, describe, expect, it } from 'vitest';
import { adoptTokenResponse, decode, getPrincipal, getToken, refresh, setToken } from './session';

const jwt = (claims: object) => `h.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.s`;
beforeEach(() => { setToken(null); localStorage.clear(); });

describe('session', () => {
  it('keeps the access token in memory only and derives the principal from claims', () => {
    setToken(jwt({ sub: 'u1', typ: 'STAFF', mfa: 123, exp: Math.floor(Date.now() / 1000) + 600 }));
    expect(getPrincipal()).toEqual({ id: 'u1', type: 'STAFF', mfaAt: 123 });
    expect(JSON.stringify({ ...localStorage })).not.toContain('h.');
    expect(sessionStorage.length).toBe(0);
  });
  it('normalises raw (/auth/*) and wrapped (portal, customer) token responses', () => {
    const t = jwt({ sub: 'c1', typ: 'CUSTOMER', mfa: null, exp: Math.floor(Date.now() / 1000) + 600 });
    expect(adoptTokenResponse({ accessToken: t })).toBe(t);
    setToken(null);
    expect(adoptTokenResponse({ data: { accessToken: t } })).toBe(t);
    expect(getToken()).toBe(t);
  });
  it('does not call /auth/refresh at boot for anonymous visitors (no session hint)', async () => {
    expect(await refresh({ boot: true })).toBeNull();
  });
  it('rejects malformed tokens without throwing', () => { expect(decode('garbage')).toBeNull(); });
});
