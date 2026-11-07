import { Helmet } from 'react-helmet-async';
import { useI18n } from '@/lib/i18n/I18nProvider';

export const SITE_NAME = 'Fincaploan';
const absolute = (path: string) => (path.startsWith('http') ? path : `${typeof window === 'undefined' ? '' : window.location.origin}${path}`);
/** JSON-LD must not be able to close the script tag. */
export const jsonLd = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

/** Same page in another locale: the locale is selected with `?lang=` so every language has its own crawlable URL. */
export const withLang = (url: string, lang: 'en' | 'hi') => {
  const base = url.replace(/([?&])lang=[a-z]{2}(&|$)/, (_m, a: string, b: string) => (b ? a : '')).replace(/[?&]$/, '');
  return lang === 'en' ? base : `${base}${base.includes('?') ? '&' : '?'}lang=${lang}`;
};

export function Seo({ title, description, canonical, robots = 'index, follow', ogImage, jsonLd: ld }: { title: string; description?: string | null; canonical?: string; robots?: string; ogImage?: string | null; jsonLd?: unknown[] }) {
  const { locale } = useI18n();
  const full = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
  const base = canonical ? absolute(canonical) : undefined;
  const url = base ? withLang(base, locale) : undefined;
  const alternates = base && robots.startsWith('index');
  return (
    <Helmet htmlAttributes={{ lang: locale }}>
      <title>{full}</title>
      {description && <meta name="description" content={description} />}
      <meta name="robots" content={robots} />
      {url && <link rel="canonical" href={url} />}
      {alternates && base && [
        <link key="en" rel="alternate" hrefLang="en" href={withLang(base, 'en')} />,
        <link key="hi" rel="alternate" hrefLang="hi" href={withLang(base, 'hi')} />,
        <link key="xd" rel="alternate" hrefLang="x-default" href={withLang(base, 'en')} />,
      ]}
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:type" content="website" />
      <meta property="og:title" content={title} />
      {description && <meta property="og:description" content={description} />}
      {url && <meta property="og:url" content={url} />}
      {ogImage && <meta property="og:image" content={absolute(ogImage)} />}
      {ld?.map((o, i) => <script key={i} type="application/ld+json">{jsonLd(o)}</script>)}
    </Helmet>
  );
}
