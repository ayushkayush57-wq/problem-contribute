import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { ApiError } from '@/lib/api/client';
import { formatDate } from '@/lib/formatting';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { dk, getGlossary, getTerm, type GlossaryItem } from '../api';
import { breadcrumbLd, definedTermLd } from '../ld';
import { Notice } from '../parts';

const initial = (t: string) => (t.charAt(0).toUpperCase().match(/[A-Z]/) ? t.charAt(0).toUpperCase() : '#');

export function GlossaryIndex() {
  const { locale } = useI18n();
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: dk.glossary(locale, q), queryFn: () => getGlossary(locale, q.trim() || undefined), placeholderData: (p) => p });
  const groups = new Map<string, GlossaryItem[]>();
  for (const t of list.data ?? []) groups.set(initial(t.term), [...(groups.get(initial(t.term)) ?? []), t]);
  const letters = [...groups.keys()].sort();
  return (
    <Container className="py-10">
      <Seo title="Finance glossary" description="Plain-language explanations of loan, credit and insurance terms such as EMI, APR, FOIR, LTV, IDV and claim settlement ratio." canonical="/glossary"
        robots={q ? 'noindex, follow' : 'index, follow'} jsonLd={[breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Glossary', path: '/glossary' }])]} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Glossary' }]} />
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">Finance glossary</h1>
      <p className="mt-2 max-w-2xl text-muted">Short, plain-language definitions. They are general information, not advice.</p>
      <form role="search" aria-label="Search the glossary" className="mt-6 max-w-md" onSubmit={(e) => e.preventDefault()}>
        <label className="block text-xs font-medium text-navy">Search terms<Input className="mt-1" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} placeholder="e.g. APR" /></label>
      </form>
      {letters.length > 1 && <nav aria-label="Jump to letter" className="mt-6 flex flex-wrap gap-2">{letters.map((l) => <a key={l} href={`#letter-${l === '#' ? 'num' : l}`} className="inline-flex size-9 items-center justify-center rounded-lg border border-line text-sm font-semibold text-brand hover:bg-surface-blue">{l}</a>)}</nav>}
      <div className="mt-6">
        {list.isLoading ? <div className="space-y-3" aria-busy="true" aria-label="Loading terms">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>
          : list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          : letters.length === 0 ? <EmptyState title={q ? 'No terms match your search' : 'No terms have been published yet'} body={q ? 'Try a different word.' : undefined} />
          : letters.map((l) => (
            <section key={l} id={`letter-${l === '#' ? 'num' : l}`} className="mb-8" aria-labelledby={`h-${l}`}>
              <h2 id={`h-${l}`} className="mb-2 text-xl font-extrabold text-navy">{l}</h2>
              <dl className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                {groups.get(l)!.map((t) => (
                  <div key={t.slug} className="p-4 transition hover:bg-surface-blue sm:p-5">
                    <dt className="font-bold"><Link to={`/glossary/${t.slug}`} className="u-link text-brand">{t.term}</Link></dt>
                    <dd className="mt-1 line-clamp-2 text-sm text-muted" lang={t.locale}>{t.definition}</dd>
                  </div>))}
              </dl>
            </section>))}
      </div>
    </Container>
  );
}

export function GlossaryTermPage() {
  const { slug = '' } = useParams();
  const { locale } = useI18n();
  const q = useQuery({ queryKey: dk.term(slug, locale), queryFn: () => getTerm(slug, locale), retry: false });
  if (q.isLoading) return <Container className="max-w-3xl py-10"><Skeleton className="mb-4 h-9 w-1/2" /><Skeleton className="h-24" /></Container>;
  if (q.error instanceof ApiError && q.error.status === 404) return <Container className="py-16"><Seo title="Term not found" robots="noindex, nofollow" /><EmptyState title="We could not find that term" action={<Link to="/glossary" className="text-brand underline">All terms</Link>} /></Container>;
  if (q.isError || !q.data) return <Container className="py-16"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Container>;
  const t = q.data;
  const path = `/glossary/${t.slug}`;
  return (
    <Container className="max-w-3xl py-10">
      <Seo title={`${t.term}: meaning and explanation`} description={t.definition.slice(0, 160)} canonical={path}
        jsonLd={[breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Glossary', path: '/glossary' }, { name: t.term, path }]), definedTermLd({ term: t.term, definition: t.definition, path })]} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Glossary', to: '/glossary' }, { name: t.term }]} />
      <article lang={t.locale}>
        <h1 className="font-display text-4xl font-extrabold sm:text-5xl">{t.term}</h1>
        <p className="mt-4 text-lg leading-relaxed">{t.definition}</p>
        <p className="mt-3 text-xs text-muted">Last updated {formatDate(t.updatedAt)}</p>
      </article>
      {t.fallback && <p className="mt-3 text-sm text-muted">This term is not yet available in your language, so the English definition is shown.</p>}
      {t.related.length > 0 && <nav aria-label="Related terms" className="mt-8"><h2 className="text-lg font-bold">Related terms</h2><ul className="mt-2 flex flex-wrap gap-2">{t.related.map((r) => <li key={r.slug}><Link to={`/glossary/${r.slug}`} className="inline-flex rounded-full border border-line px-3 py-1 text-sm text-brand hover:bg-surface-blue">{r.term}</Link></li>)}</ul></nav>}
      <div className="mt-8"><Notice>General information only, not financial advice. Terms and rules can vary by lender, insurer and product.</Notice></div>
    </Container>
  );
}
