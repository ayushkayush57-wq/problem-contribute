import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Pagination } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState, Input } from '@/components/ui/primitives';
import { Skeleton } from '@/components/ui/primitives';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { listContent, pk } from '../api';
import { Seo } from '../components/Seo';
import { Breadcrumbs, Container } from '../components/ui';
import type { ContentListQuery } from '../types';

export const LEARN_PAGE_SIZE = 12;
const DEFAULTS = { q: '' };

/** Query for the /learn listing: articles only, search term trimmed, empty values omitted. */
export function buildLearnQuery(q: string, page: number): ContentListQuery {
  const term = q.trim();
  return { type: 'ARTICLE', page, pageSize: LEARN_PAGE_SIZE, ...(term ? { q: term } : {}) };
}

let timer: ReturnType<typeof setTimeout> | undefined;
const debounce = (fn: () => void) => { clearTimeout(timer); timer = setTimeout(fn, 300); };

export default function Learn() {
  const { values, set, page } = useUrlFilters(DEFAULTS);
  const query = buildLearnQuery(values.q ?? '', page);
  const list = useQuery({ queryKey: pk.contentList(query), queryFn: () => listContent(query), placeholderData: (p) => p });
  return (
    <Container className="py-10">
      <Seo title="Guides and articles" description="Plain-language guides about loans, insurance and managing your money from the Fincaploan editorial team." canonical="/learn" robots={page > 1 || values.q ? 'noindex, follow' : 'index, follow'} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Learn' }]} />
      <h1 className="text-3xl font-extrabold sm:text-4xl">Guides and articles</h1>
      <p className="mt-2 max-w-2xl text-muted">Information to help you understand your options. Articles are general information, not advice or a recommendation.</p>
      <form className="mt-6 max-w-md" role="search" aria-label="Search articles" onSubmit={(e) => e.preventDefault()}>
        <label className="block text-xs font-medium text-navy">Search by title
          <Input className="mt-1" defaultValue={values.q} key={`q-${values.q}`} onChange={(e) => debounce(() => set({ q: e.target.value }))} placeholder="e.g. EMI" maxLength={100} /></label>
      </form>
      <div className="mt-8">
        {list.isLoading ? <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading articles">{Array.from({ length: 6 }, (_, i) => <li key={i}><Skeleton className="h-36" /></li>)}</ul>
          : list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          : !list.data || list.data.items.length === 0 ? <EmptyState title={values.q ? 'No articles match your search' : 'No articles have been published yet'} body={values.q ? 'Try a different word.' : 'Please check back soon.'} />
          : (
            <>
              <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                {list.data.items.map((a) => (
                  <li key={a.slug}><Link to={`/content/${a.slug}`} className="hover-lift block h-full rounded-2xl border border-line bg-surface p-5">
                    <h2 className="text-lg font-bold text-navy">{a.title}</h2>
                    {a.excerpt && <p className="mt-2 line-clamp-3 text-sm text-muted">{a.excerpt}</p>}
                    <p className="mt-3 text-xs text-muted">{a.author ? `By ${a.author.name}` : ''}{a.author && a.publishedAt ? ' · ' : ''}{a.publishedAt ? formatDate(a.publishedAt) : ''}</p>
                  </Link></li>
                ))}
              </ul>
              <Pagination page={page} pageSize={LEARN_PAGE_SIZE} total={list.data.total} onPage={(n) => set({ page: String(n) })} />
            </>
          )}
      </div>
    </Container>
  );
}
