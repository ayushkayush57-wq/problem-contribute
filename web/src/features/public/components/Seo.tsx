import { Helmet } from 'react-helmet-async';

export const SITE_NAME = 'Fincaploan';
const absolute = (path: string) => (path.startsWith('http') ? path : `${typeof window === 'undefined' ? '' : window.location.origin}${path}`);
/** JSON-LD must not be able to close the script tag. */
export const jsonLd = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

export function Seo({ title, description, canonical, robots = 'index, follow', ogImage, jsonLd: ld }: { title: string; description?: string | null; canonical?: string; robots?: string; ogImage?: string | null; jsonLd?: unknown[] }) {
  const full = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
  const url = canonical ? absolute(canonical) : undefined;
  return (
    <Helmet>
      <title>{full}</title>
      {description && <meta name="description" content={description} />}
      <meta name="robots" content={robots} />
      {url && <link rel="canonical" href={url} />}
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
