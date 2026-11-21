import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { Pagination } from '@/components/admin/kit';
import { Reveal } from '@/components/public/Reveal';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState, Input } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { QuoteEntryStrip } from '@/features/insurance/components/QuoteEntry';
import { useUrlFilters } from '@/lib/api/hooks';
import { listProducts, pk } from '../api';
import { categoryByKey, categoriesOf, categoryPath, useCategories } from '../categories';
import { buildProductQuery, LIST_DEFAULTS, PAGE_SIZE, SORT_OPTIONS } from '../filters';
import { ProductCard } from '../components/ProductCard';
import { Seo } from '../components/Seo';
import {
  Breadcrumbs,
  CardSkeletons,
  Container,
  Disclosure,
  INDICATIVE_NOTICE,
} from '../components/ui';
import { Link } from 'react-router-dom';
import type { Vertical } from '../types';

export default function ProductList({ vertical }: { vertical?: Vertical }) {
  const { categoryKey, key } = useParams();
  const category = categoryKey ?? key;
  const { values, set, page } = useUrlFilters(LIST_DEFAULTS);
  const { categories } = useCategories();
  const info = category ? categoryByKey(categories, category) : undefined;
  const scopeVertical = vertical ?? info?.vertical;
  const query = buildProductQuery(
    { category, vertical: category ? undefined : vertical },
    values,
    page,
  );
  const q = useQuery({
    queryKey: pk.products(query),
    queryFn: () => listProducts(query),
    placeholderData: (p) => p,
  });

  const title =
    info?.label ??
    (category
      ? category.replace(/_/g, ' ')
      : vertical === 'LOAN'
        ? 'Loans'
        : vertical === 'INSURANCE'
          ? 'Insurance'
          : 'All products');
  const base = category ? `/products?category=${category}` : '/products';
  const insuranceEmpty = scopeVertical === 'INSURANCE';
  const filtered = !!(values.q || values.city || values.amount);
  const showAmount = scopeVertical !== 'INSURANCE';
  const peers = scopeVertical ? categoriesOf(categories, scopeVertical) : [];

  return (
    <>
      <Seo
        title={title}
        description={
          info?.blurb ??
          `Browse ${title.toLowerCase()} listed on Fincaploan. Details are supplied by providers and are indicative.`
        }
        canonical={
          category
            ? `/category/${category}`
            : vertical === 'LOAN'
              ? '/loans'
              : vertical === 'INSURANCE'
                ? '/insurance'
                : '/products'
        }
        robots={page > 1 || filtered ? 'noindex, follow' : 'index, follow'}
      />
      <div className="hero-bg relative overflow-hidden border-b border-line">
        <Container className="py-8 sm:py-12">
          <Breadcrumbs
            items={[
              { name: 'Home', to: '/' },
              ...(vertical || scopeVertical
                ? [
                    {
                      name: scopeVertical === 'INSURANCE' ? 'Insurance' : 'Loans',
                      to: scopeVertical === 'INSURANCE' ? '/insurance' : '/loans',
                    },
                  ]
                : []),
              { name: title },
            ]}
          />
          <h1 className="pub-enter font-display text-3xl font-extrabold tracking-tight text-navy sm:text-5xl">
            {title}
          </h1>
          {info?.blurb && <p className="mt-2 max-w-2xl text-muted">{info.blurb}</p>}
          {peers.length > 1 && (
            <ul className="mt-5 flex flex-wrap gap-2" aria-label="Categories">
              {peers.map((c) => (
                <li key={c.key}>
                  <Link
                    to={categoryPath(c)}
                    aria-current={c.key === category ? 'page' : undefined}
                    className={`inline-flex h-11 items-center rounded-full border px-5 text-sm font-medium transition ${c.key === category ? 'border-brand bg-brand text-white glow-btn' : 'border-line bg-surface text-navy hover:border-brand hover:bg-surface-blue'}`}
                  >
                    {c.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Container>
      </div>
      {scopeVertical === 'INSURANCE' && <QuoteEntryStrip />}
      <Container className="py-8">
        <div className="grid grid-cols-1 gap-0 lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start lg:gap-8">
          <form
            className="card-premium mb-8 grid grid-cols-1 gap-4 p-4 sm:p-5 sm:grid-cols-2 lg:sticky lg:top-24 lg:grid-cols-1"
            onSubmit={(e) => e.preventDefault()}
            role="search"
            aria-label="Filter products"
          >
            <label className="block text-xs font-medium text-navy">
              Search by name
              <div className="relative mt-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <Input
                  className="pl-9"
                  defaultValue={values.q}
                  key={`q-${values.q}`}
                  onChange={(e) => debounce(() => set({ q: e.target.value }))}
                  placeholder="Product name"
                  maxLength={100}
                />
              </div>
            </label>
            <label className="block text-xs font-medium text-navy">
              City
              <Input
                className="mt-1"
                defaultValue={values.city}
                key={`c-${values.city}`}
                onChange={(e) => debounce(() => set({ city: e.target.value }))}
                placeholder="e.g. Mumbai"
                maxLength={60}
              />
            </label>
            {showAmount ? (
              <label className="block text-xs font-medium text-navy">
                Amount needed (₹)
                <Input
                  className="mt-1"
                  inputMode="numeric"
                  defaultValue={values.amount}
                  key={`a-${values.amount}`}
                  onChange={(e) => debounce(() => set({ amount: e.target.value }))}
                  placeholder="e.g. 500000"
                />
              </label>
            ) : (
              <div className="hidden lg:block" />
            )}
            <label className="block text-xs font-medium text-navy">
              Sort by
              <select
                value={values.sort}
                onChange={(e) => set({ sort: e.target.value })}
                className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-brand"
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <Button
                type="button"
                variant="ghost"
                onClick={() => set({ q: '', city: '', amount: '', sort: '' })}
                disabled={!filtered && !values.sort}
              >
                Reset
              </Button>
            </div>
          </form>
          <div className="min-w-0">
            {showAmount && values.amount && (
              <p className="mb-4 text-xs text-muted">
                Amount filtering only includes loan products that list a maximum amount at or above
                your figure, or list no maximum.
              </p>
            )}

            {q.isLoading ? (
              <CardSkeletons />
            ) : q.isError ? (
              <ErrorState error={q.error} onRetry={() => void q.refetch()} />
            ) : q.data && q.data.items.length === 0 ? (
              <EmptyState
                title={
                  insuranceEmpty && !filtered
                    ? 'Insurance products are not available right now'
                    : filtered
                      ? 'No products match your filters'
                      : `No ${title.toLowerCase()} are listed right now`
                }
                body={
                  filtered
                    ? 'Try removing a filter or changing the city or amount.'
                    : 'Please check back later or browse other categories.'
                }
                action={
                  <Button asChild variant="outline">
                    <Link to={base.startsWith('/products?') ? '/products' : '/'}>
                      {filtered ? 'Browse all products' : 'Back to home'}
                    </Link>
                  </Button>
                }
              />
            ) : (
              q.data && (
                <>
                  <p className="mb-4 text-sm font-medium text-muted" aria-live="polite">
                    {q.data.total} product{q.data.total === 1 ? '' : 's'}
                    {values.sort ? '' : ' · shown in editorial order, not a quality ranking'}
                  </p>
                  <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
                    {q.data.items.map((p, i) => (
                      <Reveal as="li" key={p.slug} index={i} className="min-w-0">
                        <ProductCard product={p} />
                      </Reveal>
                    ))}
                  </ul>
                  <Pagination
                    page={page}
                    pageSize={PAGE_SIZE}
                    total={q.data.total}
                    onPage={(n) => set({ page: String(n) })}
                  />
                </>
              )
            )}
          </div>
        </div>
        <div className="mt-10">
          <Disclosure>{INDICATIVE_NOTICE}</Disclosure>
        </div>
      </Container>
    </>
  );
}

let t: ReturnType<typeof setTimeout> | undefined;
function debounce(fn: () => void) {
  clearTimeout(t);
  t = setTimeout(fn, 350);
}
