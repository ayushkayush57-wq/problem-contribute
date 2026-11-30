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
import './product-list.css';
import './home-mock.css';
import type { Vertical } from '../types';

/** Banner theme per vertical (matches the category landing pages). */
const BANNER = {
  LOAN: { bg: 'linear-gradient(120deg, #060c2b 0%, #0c1c5c 45%, #1f4fc9 100%)', accent: '#5fd3ff' },
  INSURANCE: {
    bg: 'linear-gradient(120deg, #1a0b3d 0%, #3a1d7a 45%, #6a3fd8 100%)',
    accent: '#ffb8d2',
  },
};

/** Banner image per category: the same artwork as its homepage tile. */
const CAT_IMG: Record<
  string,
  { src: string; standing: boolean; cover?: boolean; blend?: boolean }
> = {
  personal_loan: { src: '/explore-img/pl-instant.png', standing: false },
  home_loan: { src: '/explore-img/ln-home.png', standing: false },
  car_loan: { src: '/explore-img/ln-car.png', standing: false },
  business_loan: { src: '/explore-img/ln-business.png', standing: false },
  education_loan: { src: '/explore-img/ln-education.png', standing: false },
  gold_loan: { src: '/explore-img/ln-gold.png', standing: false },
  loan_against_property: { src: '/explore-img/ln-lap.png', standing: false },
  home_loan_balance_transfer: { src: '/explore-img/ln-transfer.png', standing: false },
  loan_against_securities: { src: '/explore-img/ln-compare.png', standing: false },
  two_wheeler_loan: { src: '/explore-img/in-bike.png', standing: false, cover: true },
  health_insurance: { src: '/explore-img/in-health.png', standing: false },
  term_insurance: { src: '/explore-img/in-term.png', standing: false },
  car_insurance: { src: '/explore-img/in-car.png', standing: false },
  two_wheeler_insurance: { src: '/explore-img/in-bike.png', standing: false, cover: true },
  travel_insurance: { src: '/explore-img/in-travel.png', standing: false, blend: true },
};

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
  const theme = scopeVertical === 'INSURANCE' ? BANNER.INSURANCE : BANNER.LOAN;
  const heroImg =
    (category ? CAT_IMG[category] : undefined) ??
    (scopeVertical === 'INSURANCE'
      ? { src: '/explore-img/in-family.png', standing: false }
      : { src: '/explore-img/banner-man.png', standing: true });

  return (
    <div className="pl-light">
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
      <section
        className="pl-banner relative isolate overflow-hidden text-white"
        style={{ background: theme.bg }}
      >
        <span aria-hidden className="ex-grid absolute inset-0 -z-10" />
        <span
          aria-hidden
          className="absolute -right-24 -top-24 -z-10 size-[26rem] rounded-full border border-white/10"
        />
        <span
          aria-hidden
          className="absolute -bottom-32 left-1/3 -z-10 size-[24rem] rounded-full opacity-30 blur-3xl"
          style={{ background: theme.accent }}
        />
        <Container className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1.4fr_0.6fr]">
          <div className="py-7 lg:py-9">
            <div className="pl-crumbs">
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
            </div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight !text-white sm:text-4xl lg:text-[2.6rem]">
              {title}
            </h1>
            <p className="mt-2 max-w-2xl text-base leading-relaxed text-white/80">
              {info?.blurb ??
                (scopeVertical === 'INSURANCE'
                  ? 'Compare insurance plans from leading insurers, with details supplied by each provider.'
                  : 'Compare loans from verified banks and NBFCs on rate, fees and tenure.')}
            </p>
            {peers.length > 1 && (
              <ul className="pl-pills mt-5 flex gap-2 overflow-x-auto pb-1" aria-label="Categories">
                {peers.map((c) => (
                  <li key={c.key} className="shrink-0">
                    <Link
                      to={categoryPath(c)}
                      aria-current={c.key === category ? 'page' : undefined}
                      className={`inline-flex h-9 items-center whitespace-nowrap rounded-full px-4 text-sm font-semibold transition ${c.key === category ? 'bg-white text-[#0a1633] shadow-[0_6px_16px_rgb(0_0_0/.2)]' : 'bg-white/10 text-white ring-1 ring-white/20 hover:bg-white/20'}`}
                    >
                      {c.label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="relative hidden h-full min-h-[240px] lg:block" aria-hidden>
            <span
              className="absolute left-1/2 top-1/2 size-[260px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-40 blur-2xl"
              style={{ background: theme.accent }}
            />
            {heroImg.standing ? (
              <img
                src={heroImg.src}
                alt=""
                className="absolute bottom-0 left-1/2 h-[250px] w-auto max-w-none -translate-x-1/2 object-contain drop-shadow-[0_18px_30px_rgb(2_8_30/.35)]"
              />
            ) : (
              <span className="hc-c0 absolute left-1/2 top-1/2 grid size-[200px] -translate-x-1/2 -translate-y-1/2 rotate-3 place-items-center overflow-hidden rounded-[28px] shadow-[0_20px_44px_rgb(2_8_30/.4)] ring-4 ring-white/20">
                <img
                  src={heroImg.src}
                  alt=""
                  className={`size-full ${heroImg.cover ? 'object-cover' : 'object-contain'} ${heroImg.blend ? 'mix-blend-multiply' : ''}`}
                />
              </span>
            )}
          </div>
        </Container>
      </section>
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
    </div>
  );
}

let t: ReturnType<typeof setTimeout> | undefined;
function debounce(fn: () => void) {
  clearTimeout(t);
  t = setTimeout(fn, 350);
}
