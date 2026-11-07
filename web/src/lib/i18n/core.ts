import { en, type MessageKey } from './locales/en';

export const LOCALES = ['en', 'hi'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
export const STORAGE_KEY = 'fin_locale';

export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v);

export interface HiFile {
  meta: { locale: string; reviewStatus: string; note: string };
  strings: Record<string, { text: string; needsReview: boolean }>;
}
export type Bundle = Partial<Record<MessageKey, string>>;

/** Flatten a locale file to plain strings. Unknown keys are dropped so a typo can never inject text. */
export function toBundle(file: HiFile): Bundle {
  const out: Bundle = {};
  for (const [k, v] of Object.entries(file.strings)) if (k in en && typeof v.text === 'string' && v.text.trim()) out[k as MessageKey] = v.text;
  return out;
}

/** Keys still flagged for human review (used by tests and the translator hand-off). */
export const needsReviewKeys = (file: HiFile): string[] => Object.entries(file.strings).filter(([, v]) => v.needsReview).map(([k]) => k);

export function translate(bundle: Bundle | null, key: MessageKey, vars?: Record<string, string | number>): string {
  const raw = bundle?.[key] ?? en[key];
  return vars ? raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m)) : raw;
}

export function readStoredLocale(): Locale | null {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return isLocale(v) ? v : null;
  } catch {
    return null;
  }
}
export function storeLocale(l: Locale): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, l);
  } catch {
    /* private mode or blocked storage: the choice just won't persist */
  }
}

/** Priority: explicit ?lang= in the URL (shareable, crawlable), then the saved choice, then English. */
export function detectLocale(search: string): Locale {
  const q = new URLSearchParams(search).get('lang');
  if (isLocale(q)) return q;
  return readStoredLocale() ?? DEFAULT_LOCALE;
}
