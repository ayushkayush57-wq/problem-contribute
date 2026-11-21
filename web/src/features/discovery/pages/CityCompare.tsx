import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ErrorState } from '@/components/feedback/feedback';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { ApiError } from '@/lib/api/client';
import { formatBps, formatDate, formatPaiseCompact } from '@/lib/formatting';
import { dk, getCity, getLenderComparison, type CompareSide } from '../api';
import { breadcrumbLd, compact, faqLd } from '../ld';
import { CalcLinks, EditorialBlock, Faqs, Notice, ProductTable, UpdatedOn, rateRange } from '../parts';

const NotFound = ({ what }: { what: string }) => <Container className="py-16"><Seo title={`${what} not found`} robots="noindex, nofollow" /><EmptyState title={`We could not find that ${what.toLowerCase()}`} action={<Link to="/loans" className="text-brand underline">Browse loans</Link>} /></Container>;

export function CityPage() {
  const { categoryKey = '', city = '' } = useParams();
  const q = useQuery({ queryKey: dk.city(categoryKey, city), queryFn: () => getCity(categoryKey, city), retry: false });
  if (q.isLoading) return <Container className="py-10"><Skeleton className="mb-4 h-9 w-2/3" /><Skeleton className="h-40" /></Container>;
  if (q.error instanceof ApiError && q.error.status === 404) return <NotFound what="Page" />;
  if (q.isError || !q.data) return <Container className="py-16"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Container>;
  const d = q.data;
  const path = `/loans/${d.category.key}/in/${d.citySlug}`;
  const title = `${d.category.name} in ${d.city}`;
  return (
    <Container className="py-10">
      {/* Thin-content guard: fewer than 2 products that explicitly serve the city => noindex (the sitemap also omits it). */}
      <Seo title={title} description={`${d.category.name} options for ${d.city}: ${d.explicitCount} product${d.explicitCount === 1 ? '' : 's'} from ${d.lenders.length} lender${d.lenders.length === 1 ? '' : 's'}, with advertised rate ranges and the date they were verified.`} canonical={path} robots={d.indexable ? 'index, follow' : 'noindex, follow'}
        jsonLd={compact([breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Loans', path: '/loans' }, { name: d.category.name, path: `/loans/${d.category.key}` }, { name: d.city, path }]), faqLd(d.faqs)])} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Loans', to: '/loans' }, { name: d.category.name, to: `/loans/${d.category.key}` }, { name: d.city }]} />
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">{title}</h1>
      <p className="mt-2 max-w-3xl text-muted">Advertised rates for {d.category.name.toLowerCase()} products that serve {d.city}: {rateRange(d.rateRange.minRateBps, d.rateRange.maxRateBps)}. Your own rate depends on your profile and the lender’s decision.</p>
      <UpdatedOn date={d.updatedOn} label="Data last verified" />
      <section className="mt-6" aria-labelledby="cp-h"><h2 id="cp-h" className="mb-3 text-xl font-bold">Products serving {d.city}</h2>
        {d.products.length ? <ProductTable products={d.products} caption={`${d.category.name} serving ${d.city}`} /> : <p className="text-sm text-muted">No product lists {d.city} explicitly yet.</p>}</section>
      {d.nationalProducts.length > 0 && <section className="mt-8" aria-labelledby="np-h"><h2 id="np-h" className="mb-1 text-xl font-bold">Also offered across India</h2><p className="mb-3 text-sm text-muted">These products do not restrict by city; confirm availability for your pincode with the lender.</p><ProductTable products={d.nationalProducts} caption="Nationwide products" /></section>}
      <EditorialBlock e={d.editorial} />
      <Faqs faqs={d.faqs} />
      <CalcLinks category={d.category.key} />
      <p className="mt-6 text-sm"><Link className="u-link text-brand" to="/rates">See rate trends</Link> · <Link className="u-link text-brand" to="/lenders">All lenders</Link></p>
      <div className="mt-6"><Notice>{d.notice}</Notice></div>
    </Container>
  );
}

const Row = ({ label, a, b }: { label: string; a: string; b: string }) => <tr className="border-t border-line"><th scope="row" className="p-3 text-left font-medium text-muted">{label}</th><td className="p-3">{a}</td><td className="p-3">{b}</td></tr>;
const amt = (s: CompareSide) => (s.minAmountMinor || s.maxAmountMinor ? `${formatPaiseCompact(s.minAmountMinor)} to ${formatPaiseCompact(s.maxAmountMinor)}` : '—');
const ten = (s: CompareSide) => (s.minTenureMonths || s.maxTenureMonths ? `${s.minTenureMonths ?? '?'} to ${s.maxTenureMonths ?? '?'} months` : '—');
const fee = (s: CompareSide) => (s.processingFeeBpsMin != null || s.processingFeeBpsMax != null ? `${formatBps(s.processingFeeBpsMin)} to ${formatBps(s.processingFeeBpsMax)}` : '—');

export function LenderComparePage() {
  const { pair = '' } = useParams();
  const [sp] = useSearchParams();
  const category = sp.get('category') ?? '';
  const q = useQuery({ queryKey: dk.compare(pair, category), queryFn: () => getLenderComparison(pair, category || undefined), retry: false });
  if (q.isLoading) return <Container className="py-10"><Skeleton className="mb-4 h-9 w-2/3" /><Skeleton className="h-56" /></Container>;
  if (q.error instanceof ApiError && q.error.status === 404) return <NotFound what="Comparison" />;
  if (q.isError || !q.data) return <Container className="py-16"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Container>;
  const d = q.data;
  const path = `/compare/${pair}?category=${d.category.key}`;
  const title = `${d.a.name} vs ${d.b.name}: ${d.category.name}`;
  return (
    <Container className="py-10">
      <Seo title={title} description={`Side-by-side facts for ${d.a.name} and ${d.b.name} ${d.category.name.toLowerCase()}: advertised rate ranges, amounts, tenures and fees with verification dates. Not a ranking.`} canonical={path}
        jsonLd={[breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Compare', path: '/compare' }, { name: title, path }])]} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Compare', to: '/compare' }, { name: `${d.a.name} vs ${d.b.name}` }]} />
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">{d.a.name} vs {d.b.name}</h1>
      <p className="mt-2 text-muted">{d.category.name}. Facts as supplied by each lender; the better choice depends on your profile.</p>
      {d.commonCategories.length > 1 && <p className="mt-2 text-sm">Also compare: {d.commonCategories.filter((c) => c !== d.category.key).map((c) => <Link key={c} className="mr-3 text-brand underline" to={`/compare/${pair}?category=${c}`}>{c.replace(/_/g, ' ')}</Link>)}</p>}
      <div className="mt-6 overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <caption className="sr-only">{title}</caption>
          <thead className="bg-surface-blue text-xs"><tr><th scope="col" className="p-3 text-muted">Feature</th><th scope="col" className="p-3 text-navy"><Link className="u-link" to={`/lenders/${d.a.slug}`}>{d.a.name}</Link></th><th scope="col" className="p-3 text-navy"><Link className="u-link" to={`/lenders/${d.b.slug}`}>{d.b.name}</Link></th></tr></thead>
          <tbody>
            <Row label="Products in this category" a={String(d.a.productCount)} b={String(d.b.productCount)} />
            <Row label="Advertised interest rate" a={rateRange(d.a.minRateBps, d.a.maxRateBps)} b={rateRange(d.b.minRateBps, d.b.maxRateBps)} />
            <Row label="Loan amount" a={amt(d.a)} b={amt(d.b)} />
            <Row label="Tenure" a={ten(d.a)} b={ten(d.b)} />
            <Row label="Processing fee" a={fee(d.a)} b={fee(d.b)} />
            <Row label="Prepayment" a={d.a.prepaymentTerms ?? 'See product page'} b={d.b.prepaymentTerms ?? 'See product page'} />
            <Row label="Foreclosure" a={d.a.foreclosureTerms ?? 'See product page'} b={d.b.foreclosureTerms ?? 'See product page'} />
            <Row label="Data last verified" a={formatDate(d.a.updatedOn)} b={formatDate(d.b.updatedOn)} />
          </tbody>
        </table>
      </div>
      <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2"><div><h2 className="mb-2 text-lg font-bold">{d.a.name} products</h2><ProductTable products={d.a.products} caption={`${d.a.name} products`} /></div><div><h2 className="mb-2 text-lg font-bold">{d.b.name} products</h2><ProductTable products={d.b.products} caption={`${d.b.name} products`} /></div></section>
      <EditorialBlock e={d.editorial} />
      <CalcLinks category={d.category.key} />
      <div className="mt-6"><Notice>{d.notice}</Notice></div>
    </Container>
  );
}
