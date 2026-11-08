import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from './locales/en';
import hi from './locales/hi.json';
import { detectLocale, needsReviewKeys, readStoredLocale, STORAGE_KEY, storeLocale, toBundle, translate, type HiFile } from './core';

const file = hi as HiFile;

describe('translator', () => {
  it('falls back to English for missing keys and interpolates variables', () => {
    expect(translate(null, 'nav.loans')).toBe('Loans');
    expect(translate({ 'nav.loans': 'ऋण' }, 'nav.loans')).toBe('ऋण');
    expect(translate({}, 'nav.compare')).toBe('Compare');
    expect(translate(null, 'nav.view', { name: 'Loans' })).toBe('View Loans');
    expect(translate(null, 'nav.view', {})).toBe('View {name}');
  });
  it('Hindi bundle covers every English key, keeps placeholders and flags everything for review', () => {
    const keys = Object.keys(en);
    expect(Object.keys(file.strings).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(ph(file.strings[k]!.text), k).toBe(ph(en[k as keyof typeof en]));
      expect(file.strings[k]!.text.trim().length).toBeGreaterThan(0);
    }
    expect(needsReviewKeys(file).length).toBe(keys.length);
    expect(file.meta.reviewStatus).toMatch(/NEEDS_HUMAN_REVIEW/);
  });
  it('toBundle drops unknown keys', () => {
    const b = toBundle({ ...file, strings: { ...file.strings, 'evil.key': { text: 'x', needsReview: true } } });
    expect(b).not.toHaveProperty('evil.key');
    expect(b['nav.loans']).toBeTruthy();
  });
});

describe('locale detection and persistence', () => {
  afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear(); });
  it('?lang= beats storage, storage beats default, junk is ignored', () => {
    expect(detectLocale('')).toBe('en');
    storeLocale('hi');
    expect(readStoredLocale()).toBe('hi');
    expect(detectLocale('')).toBe('hi');
    expect(detectLocale('?lang=en')).toBe('en');
    expect(detectLocale('?lang=xx')).toBe('hi');
  });
  it('never throws when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readStoredLocale()).toBeNull();
    expect(() => storeLocale('hi')).not.toThrow();
    expect(detectLocale('')).toBe('en');
    expect(STORAGE_KEY).toBe('fin_locale');
  });
});
