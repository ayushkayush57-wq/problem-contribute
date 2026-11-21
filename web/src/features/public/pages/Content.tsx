import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import { ApiError, API_BASE } from '@/lib/api/client';
import { formatDate } from '@/lib/formatting';
import { getContent, pk, resolveRedirect } from '../api';
import { Seo } from '../components/Seo';
import { Breadcrumbs, Container } from '../components/ui';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** Renders a CMS page. `html` is sanitised server-side and is the only field injected as HTML. */
export function CmsPage({ slug, fallbackTitle }: { slug: string; fallbackTitle?: string }) {
  const { locale } = useI18n();
  const q = useQuery({
    queryKey: pk.content(slug, locale),
    queryFn: () => getContent(slug, locale),
    retry: false,
  });
  const notFound = q.error instanceof ApiError && q.error.status === 404;
  if (q.isLoading)
    return (
      <Container className="max-w-3xl py-10">
        <Skeleton className="mb-4 h-9 w-2/3" />
        <Skeleton className="mb-2 h-4" />
        <Skeleton className="mb-2 h-4" />
        <Skeleton className="h-4 w-1/2" />
      </Container>
    );
  if (notFound)
    return (
      <Container className="max-w-3xl py-16">
        <Seo title={fallbackTitle ?? 'Page not found'} robots="noindex, nofollow" />
        <EmptyState
          title={fallbackTitle ? `${fallbackTitle}: content coming soon` : 'Page not found'}
          body={
            fallbackTitle ? 'This page has not been published yet.' : 'We could not find that page.'
          }
          action={
            <Link to="/" className="text-brand underline">
              Back to home
            </Link>
          }
        />
      </Container>
    );
  if (q.isError)
    return (
      <Container className="max-w-3xl py-16">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Container>
    );
  const c = q.data!;
  const og = c.seo.og.imageMediaId ? `${API_BASE}/media/${c.seo.og.imageMediaId}` : null;
  return (
    <div className="bg-surface-alt/50">
      <Container className="max-w-3xl py-10 pb-20">
        <Seo
          title={c.seo.title}
          description={c.seo.description}
          canonical={`/${c.slug}`}
          robots={c.seo.robots}
          ogImage={og}
          jsonLd={c.structuredData}
        />
        {c.breadcrumbs.length > 0 && (
          <Breadcrumbs items={c.breadcrumbs.map((b) => ({ name: b.name, to: b.path }))} />
        )}
        <article lang={c.locale ?? 'en'}>
          <h1 className="text-balance text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">
            {c.title}
          </h1>
          {c.excerpt && (
            <p className="mt-4 text-lg leading-relaxed text-muted sm:text-xl">{c.excerpt}</p>
          )}
          <p className="mt-5 border-b border-line pb-6 text-sm text-muted">
            {c.author && (
              <>
                By <strong className="text-navy">{c.author.name}</strong>
                {c.author.credentials ? `, ${c.author.credentials}` : ''} ·{' '}
              </>
            )}
            {c.publishedAt ? <>Published {formatDate(c.publishedAt)} · </> : null}Updated{' '}
            {formatDate(c.updatedAt)}
          </p>
          <div
            className="rich mt-8 text-[1.0625rem] leading-8 [&_a]:text-brand [&_h2]:mt-10 [&_h2]:text-2xl [&_h2]:font-extrabold [&_h3]:mt-8 [&_h3]:text-xl [&_img]:rounded-2xl [&_p]:mt-4"
            // eslint-disable-next-line no-restricted-syntax -- `html` is sanitised server-side (GET /content/*slug); the only field injected as HTML
            dangerouslySetInnerHTML={{ __html: c.html }}
          />
          {c.sources.length > 0 && (
            <section className="mt-10 rounded-2xl border border-line bg-surface-blue/60 p-5">
              <h2 className="text-base font-bold">Sources</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {c.sources.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </section>
          )}
          {c.author?.bio && (
            <section className="mt-6 rounded-2xl border border-line bg-surface p-5 text-sm shadow-card">
              <h2 className="text-base font-bold">About the author</h2>
              <p className="mt-1">{c.author.bio}</p>
            </section>
          )}
        </article>
        {c.related.length > 0 && (
          <nav
            aria-label="Related"
            className="mt-10 rounded-3xl border border-line bg-surface p-6 shadow-card"
          >
            <h2 className="text-base font-bold">Related</h2>
            <ul className="mt-3 space-y-2">
              {c.related.map((r) => (
                <li key={r.slug}>
                  <Link className="u-link text-brand" to={`/content/${r.slug}`}>
                    {r.title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </Container>
    </div>
  );
}

/** Root-level CMS routing: the backend (sitemap, canonical, breadcrumbs) addresses pages as `/<slug>`, so any path no other route owns is tried as a redirect, then as a CMS page. */
export function RootContent() {
  const path = '/' + (useParams()['*'] ?? '').replace(/^\/+|\/+$/g, '');
  const nav = useNavigate();
  const redirect = useQuery({
    queryKey: ['redirect', path],
    queryFn: () => resolveRedirect(path),
    retry: false,
    staleTime: 60_000,
  });
  const to = redirect.data?.to;
  useEffect(() => {
    if (to && to !== path && to.startsWith('/') && !to.startsWith('//')) nav(to, { replace: true });
  }, [to, path, nav]);
  if (redirect.isLoading || to)
    return (
      <Container className="py-16">
        <Skeleton className="h-9 w-1/2" />
      </Container>
    );
  return <CmsPage key={path} slug={path.slice(1)} />;
}

export default function ContentRoute() {
  const slug = (useParams()['*'] ?? '').replace(/^\/+|\/+$/g, '');
  return slug ? (
    <CmsPage key={slug} slug={slug} />
  ) : (
    <Container className="py-16">
      <EmptyState title="Page not found" />
    </Container>
  );
}
