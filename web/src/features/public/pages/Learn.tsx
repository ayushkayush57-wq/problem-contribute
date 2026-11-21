import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Pagination } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState, Input } from '@/components/ui/primitives';
import { Skeleton } from '@/components/ui/primitives';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { listLearn } from '@/features/discovery/api';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { Seo } from '../components/Seo';
import { Breadcrumbs, Container } from '../components/ui';
import type { ContentListQuery } from '../types';

export const LEARN_PAGE_SIZE = 12;
const DEFAULTS = { q: '', type: 'ARTICLE', category: '', author: '' };

/** Query for the /learn listing: articles only, search term trimmed, empty values omitted. */
export function buildLearnQuery(q: string, page: number): ContentListQuery {
  const term = q.trim();
  return { type: 'ARTICLE', page, pageSize: LEARN_PAGE_SIZE, ...(term ? { q: term } : {}) };
}

let timer: ReturnType<typeof setTimeout> | undefined;
const debounce = (fn: () => void) => {
  clearTimeout(timer);
  timer = setTimeout(fn, 300);
};
const TYPE_LABEL: Record<string, string> = {
  ARTICLE: 'Articles',
  LANDING: 'Guides',
  COMPARISON: 'Comparisons',
  GLOSSARY: 'Glossary pages',
  CATEGORY: 'Topics',
  PAGE: 'Pages',
  ALL: 'All',
};

export default function Learn() {
  const { values, set, page } = useUrlFilters(DEFAULTS);
  const { t } = useI18n();
  const params = {
    ...(values.type !== 'ALL' ? { type: values.type } : {}),
    category: values.category,
    author: values.author,
    q: (values.q ?? '').trim(),
    page,
    pageSize: LEARN_PAGE_SIZE,
  };
  const list = useQuery({
    queryKey: ['public', 'learn', params],
    queryFn: () => listLearn(params),
    placeholderData: (p) => p,
  });
  const facets = list.data?.facets;
  const filtered = !!(values.q || values.category || values.author || values.type !== 'ARTICLE');
  return (
    <div className="bg-surface-alt/50">
      <Container className="py-10 pb-20">
        <Seo
          title="Guides and articles"
          description="Plain-language guides about loans, insurance and managing your money from the Fincaploan editorial team."
          canonical="/learn"
          robots={page > 1 || filtered ? 'noindex, follow' : 'index, follow'}
        />
        <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: t('nav.learn') }]} />
        <h1 className="text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">
          {t('nav.guides')}
        </h1>
        <p className="mt-3 max-w-2xl text-lg leading-relaxed text-muted">
          Information to help you understand your options. Articles are general information, not
          advice or a recommendation. See also the{' '}
          <Link to="/glossary" className="u-link text-brand">
            glossary
          </Link>{' '}
          and{' '}
          <Link to="/calculators" className="u-link text-brand">
            calculators
          </Link>
          .
        </p>
        <form
          className="mt-8 grid grid-cols-1 gap-3 rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-5 sm:grid-cols-2 lg:grid-cols-4"
          role="search"
          aria-label="Search and filter articles"
          onSubmit={(e) => e.preventDefault()}
        >
          <label className="block text-xs font-medium text-navy">
            Search by title
            <Input
              className="mt-1"
              defaultValue={values.q}
              key={`q-${values.q}`}
              onChange={(e) => debounce(() => set({ q: e.target.value }))}
              placeholder="e.g. EMI"
              maxLength={100}
            />
          </label>
          <label className="block text-xs font-medium text-navy">
            Type
            <select
              className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
              value={values.type}
              onChange={(e) => set({ type: e.target.value })}
            >
              <option value="ALL">{TYPE_LABEL.ALL}</option>
              {(facets?.types ?? [{ type: 'ARTICLE', count: 0 }]).map((x) => (
                <option key={x.type} value={x.type}>
                  {TYPE_LABEL[x.type] ?? x.type}
                  {x.count ? ` (${x.count})` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-navy">
            Category
            <select
              className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
              value={values.category}
              onChange={(e) => set({ category: e.target.value })}
            >
              <option value="">All categories</option>
              {facets?.categories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.title} ({c.count})
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-navy">
            Author
            <select
              className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
              value={values.author}
              onChange={(e) => set({ author: e.target.value })}
            >
              <option value="">All authors</option>
              {facets?.authors.map((a) => (
                <option key={a.slug} value={a.slug}>
                  {a.name}
                  {a.credentials ? `, ${a.credentials}` : ''}
                </option>
              ))}
            </select>
          </label>
        </form>
        <div className="mt-8">
          {list.isLoading ? (
            <ul
              className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
              aria-busy="true"
              aria-label="Loading articles"
            >
              {Array.from({ length: 6 }, (_, i) => (
                <li key={i}>
                  <Skeleton className="h-36" />
                </li>
              ))}
            </ul>
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : !list.data || list.data.items.length === 0 ? (
            <EmptyState
              title={
                filtered ? 'No articles match your filters' : 'No articles have been published yet'
              }
              body={filtered ? 'Try different filters.' : 'Please check back soon.'}
            />
          ) : (
            <>
              <ul className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {list.data.items.map((a) => (
                  <li key={a.slug}>
                    <Link to={`/content/${a.slug}`} className="card-premium group block h-full p-6">
                      <p className="eyebrow inline-block rounded-full bg-surface-blue px-3 py-1">
                        {TYPE_LABEL[a.type] ?? a.type}
                      </p>
                      <h2 className="mt-3 text-lg font-extrabold leading-snug text-navy group-hover:text-brand">
                        {a.title}
                      </h2>
                      {a.excerpt && (
                        <p className="mt-2 line-clamp-3 text-sm text-muted">{a.excerpt}</p>
                      )}
                      <p className="mt-4 text-xs text-muted">
                        {a.author ? `By ${a.author.name}` : ''}
                        {a.author && a.publishedAt ? ' · ' : ''}
                        {a.publishedAt ? formatDate(a.publishedAt) : ''}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
              <Pagination
                page={page}
                pageSize={LEARN_PAGE_SIZE}
                total={list.data.total}
                onPage={(n) => set({ page: String(n) })}
              />
            </>
          )}
        </div>
      </Container>
    </div>
  );
}
