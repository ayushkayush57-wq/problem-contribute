import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __queued, __resetForTests, anonId, flush, hasConsent, track, trackPageView } from './analytics';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  __resetForTests();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('analytics client', () => {
  it('is a no-op until the visitor accepts: nothing queued, no anonymous id created', () => {
    track('visit', { path: '/' });
    expect(__queued()).toBe(0);
    expect(anonId()).toBeNull();
    expect(store.size).toBe(0);
    expect(hasConsent()).toBe(false);
  });

  it('stays a no-op after an explicit rejection', async () => {
    const { setCookieChoice } = await import('@/features/public/attribution');
    setCookieChoice('rejected');
    track('visit');
    expect(__queued()).toBe(0);
    expect(anonId()).toBeNull();
  });

  it('queues after acceptance, batches, and sends with the anonymous id and consent state', async () => {
    const { setCookieChoice } = await import('@/features/public/attribution');
    setCookieChoice('accepted');
    const beacon = vi.fn(() => true);
    vi.stubGlobal('navigator', { sendBeacon: beacon, doNotTrack: null });
    track('product_view', { product: 'x' });
    track('offer_view', { lender: 'y' });
    expect(__queued()).toBe(2);
    flush(true);
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, blob] = beacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toMatch(/\/api\/v1\/events$/);
    const body = JSON.parse(await blob.text()) as { anonId: string; consent: string; events: { name: string }[] };
    expect(body.consent).toBe('ANALYTICS');
    expect(body.anonId).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(body.events.map((e) => e.name)).toEqual(['product_view', 'offer_view']);
    expect(__queued()).toBe(0);
  });

  it('respects Do-Not-Track even after acceptance', async () => {
    const { setCookieChoice } = await import('@/features/public/attribution');
    setCookieChoice('accepted');
    vi.stubGlobal('navigator', { sendBeacon: vi.fn(), doNotTrack: '1' });
    track('visit');
    expect(__queued()).toBe(0);
  });

  it('page views carry the path only (never the query string) and skip account and admin areas', async () => {
    const { setCookieChoice } = await import('@/features/public/attribution');
    setCookieChoice('accepted');
    vi.stubGlobal('navigator', { sendBeacon: vi.fn(() => true), doNotTrack: null });
    trackPageView('/admin/leads');
    trackPageView('/reset-password', '?token=secret');
    trackPageView('/account/profile');
    expect(__queued()).toBe(0);
    trackPageView('/loans', '?utm_source=newsletter&token=abc');
    expect(__queued()).toBe(1);
    const sent = vi.fn(() => true);
    vi.stubGlobal('navigator', { sendBeacon: sent, doNotTrack: null });
    flush(true);
    const blob = (sent.mock.calls[0] as unknown as [string, Blob])[1];
    const text = await blob.text();
    expect(text).toContain('"path":"/loans"');
    expect(text).toContain('"source":"newsletter"');
    expect(text).not.toContain('abc');
  });
});
