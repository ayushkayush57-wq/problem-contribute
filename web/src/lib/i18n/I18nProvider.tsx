import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MessageKey } from './locales/en';
import { detectLocale, storeLocale, toBundle, translate, type Bundle, type HiFile, type Locale } from './core';

interface I18n {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

const Ctx = createContext<I18n | null>(null);

/** Lazy locale bundles: English ships in the main chunk; Hindi is a separate chunk fetched only when selected. */
const loaders: Partial<Record<Locale, () => Promise<Bundle>>> = {
  hi: async () => toBundle((await import('./locales/hi.json')).default as HiFile),
};

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => (typeof window === 'undefined' ? 'en' : detectLocale(window.location.search)));
  const [bundles, setBundles] = useState<Partial<Record<Locale, Bundle>>>({});

  // react-helmet (Seo) strips the `lang` it owns when a public page unmounts; pages outside it (account, admin) must keep a language.
  useEffect(() => {
    const el = document.documentElement;
    const keep = () => { if (el.lang !== locale) el.lang = locale; };
    keep();
    const mo = new MutationObserver(keep);
    mo.observe(el, { attributes: true, attributeFilter: ['lang'] });
    return () => mo.disconnect();
  }, [locale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    const load = loaders[locale];
    if (!load || bundles[locale]) return;
    let live = true;
    load().then((b) => { if (live) setBundles((s) => ({ ...s, [locale]: b })); }).catch(() => undefined); // falls back to English
    return () => { live = false; };
  }, [locale, bundles]);

  const setLocale = useCallback((l: Locale) => { storeLocale(l); setLocaleState(l); }, []);
  const value = useMemo<I18n>(() => ({
    locale, setLocale,
    t: (key, vars) => translate(bundles[locale] ?? null, key, vars),
  }), [locale, bundles, setLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Outside a provider (unit tests of leaf components) it degrades to English rather than throwing. */
export function useI18n(): I18n {
  const c = useContext(Ctx);
  return c ?? { locale: 'en', setLocale: () => undefined, t: (k, v) => translate(null, k, v) };
}
