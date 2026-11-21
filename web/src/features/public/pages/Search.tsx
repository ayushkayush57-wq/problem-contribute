import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Pagination } from '@/components/admin/kit';
import { Reveal } from '@/components/public/Reveal';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState } from '@/components/ui/primitives';
import { listProducts, pk } from '../api';
import { PAGE_SIZE } from '../filters';
import { ProductCard } from '../components/ProductCard';
import { Seo } from '../components/Seo';
import { CardSkeletons, Container } from '../components/ui';
import { addRecent } from '../recentSearches';

export default function SearchPage() {
  const [sp, setSp] = useSearchParams();
  const term = (sp.get('q') ?? '').trim().slice(0, 100);
  const pageNo = Math.max(1, Number(sp.get('page')) || 1);
  const query = { q: term, page: pageNo, pageSize: PAGE_SIZE };
  const q = useQuery({
    queryKey: pk.products(query),
    queryFn: () => {
      addRecent(term);
      return listProducts(query);
    },
    enabled: term.length > 0,
  });
  return (
    <Container className="py-10 sm:py-14">
      <Seo title={term ? `Search: ${term}` : 'Search'} robots="noindex, follow" />
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-navy sm:text-4xl">
        {term ? `Results for "${term}"` : 'Search products'}
      </h1>
      <p className="mt-1 text-sm text-muted">
        Search matches product names. Use the filters on category pages to narrow by city or amount.
      </p>
      <div className="mt-6">
        {!term ? (
          <EmptyState
            title="Type something to search"
            body="Use the search box in the header to find a product by name."
            action={
              <Link
                className="inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white"
                to="/products"
              >
                Browse all products
              </Link>
            }
          />
        ) : q.isLoading ? (
          <CardSkeletons n={3} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data && q.data.items.length === 0 ? (
          <EmptyState
            title={`No products match "${term}"`}
            body="Check the spelling or browse by category."
            action={
              <Link
                className="inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white"
                to="/products"
              >
                Browse all products
              </Link>
            }
          />
        ) : (
          q.data && (
            <>
              <p className="mb-3 text-sm text-muted" aria-live="polite">
                {q.data.total} result{q.data.total === 1 ? '' : 's'}
              </p>
              <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {q.data.items.map((p, i) => (
                  <Reveal as="li" key={p.slug} index={i} className="min-w-0">
                    <ProductCard product={p} />
                  </Reveal>
                ))}
              </ul>
              <Pagination
                page={pageNo}
                pageSize={PAGE_SIZE}
                total={q.data.total}
                onPage={(n) => setSp({ q: term, page: String(n) })}
              />
            </>
          )
        )}
      </div>
    </Container>
  );
}
