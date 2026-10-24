import { beforeEach, describe, expect, it } from 'vitest';
import { CLICK_TTL_MS, captureAttribution, getClickId, setCookieChoice, getCookieChoice } from './attribution';

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); document.cookie = 'fin_cc=; Max-Age=0; Path=/'; });

describe('captureAttribution', () => {
  it('stores a valid fin_ref and utm', () => {
    const a = captureAttribution('?fin_ref=abc123XY&utm_source=news&product=hdfc-loan');
    expect(a.clickId).toBe('abc123XY'); expect(a.utm).toEqual({ utm_source: 'news' }); expect(a.product).toBe('hdfc-loan');
    expect(getClickId()).toBe('abc123XY');
  });
  it('rejects invalid fin_ref', () => {
    captureAttribution('?fin_ref=bad!'); captureAttribution('?fin_ref=short');
    expect(getClickId()).toBeUndefined();
  });
  it('falls back to localStorage within 30 days then expires', () => {
    const t0 = 1_000_000;
    captureAttribution('?fin_ref=abc123XY', t0); sessionStorage.clear();
    expect(getClickId(t0 + 1000)).toBe('abc123XY');
    expect(getClickId(t0 + CLICK_TTL_MS + 1)).toBeUndefined();
    expect(localStorage.getItem('fin_ref_v1')).toBeNull();
  });
});
describe('cookie consent', () => {
  it('accept sets fin_cc, reject never does', () => {
    setCookieChoice('rejected'); expect(document.cookie).not.toContain('fin_cc=1'); expect(getCookieChoice()).toBe('rejected');
    setCookieChoice('accepted'); expect(document.cookie).toContain('fin_cc=1');
    setCookieChoice('rejected'); expect(document.cookie).not.toContain('fin_cc=1');
  });
});
