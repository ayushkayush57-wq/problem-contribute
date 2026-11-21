import { Languages } from 'lucide-react';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { LOCALES, type Locale } from '@/lib/i18n/core';

/** Native <select>: keyboard and screen-reader friendly, no extra dependency. Each option is labelled in its own script. */
export function LanguageSwitcher({ className = '' }: { className?: string }) {
  const { locale, setLocale, t } = useI18n();
  return (
    <label className={`inline-flex items-center gap-1.5 text-sm text-ink ${className}`}>
      <Languages className="size-4 text-muted" aria-hidden />
      <span className="sr-only">{t('lang.label')}</span>
      <select
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        className="h-11 rounded-full border border-line bg-surface px-3 text-sm text-ink transition hover:border-brand/40"
        data-testid="lang-switcher"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {l === 'en' ? 'English' : 'हिन्दी'}
          </option>
        ))}
      </select>
    </label>
  );
}
