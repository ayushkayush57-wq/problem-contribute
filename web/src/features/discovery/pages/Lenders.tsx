import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Globe, Mail, Phone, ShieldAlert } from 'lucide-react';
import { ErrorState } from '@/components/feedback/feedback';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import { formatPaiseCompact } from '@/lib/formatting';
import { ProviderLogo } from '@/features/public/components/ProviderLogo';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { dk, getLender, getLenders } from '../api';
import { breadcrumbLd, compact, faqLd, financialProductLd, organizationLd } from '../ld';
import { CalcLinks, EditorialBlock, Faqs, Notice, ProductTable, UpdatedOn, rateRange } from '../parts';

export function LendersIndex() {
  const q = useQuery({ queryKey: dk.lenders, queryFn: getLenders });
  return (
    <Container className="py-10">
      <Seo title="Lenders and insurers" description="Profiles of the lenders and insurers on Fincaploan: products, advertised rate ranges with the date they were verified, eligibility summary and customer care." canonical="/lenders"
        jsonLd={[breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Lenders', path: '/lenders' }])]} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Lenders' }]} />
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">Lenders and insurers</h1>
      <p className="mt-2 max-w-2xl text-muted">Everything shown comes from the provider and carries the date it was last verified. The list is alphabetical, not a ranking.</p>
      <div className="mt-8">
        {q.isLoading ? <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading lenders">{Array.from({ length: 6 }, (_, i) => <li key={i}><Skeleton className="h-32" /></li>)}</ul>
          : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          : !q.data || q.data.length === 0 ? <EmptyState title="No lenders are listed yet" body="Please check back soon." />
          : <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{q.data.map((l) => (
            <li key={l.slug}><Link to={`/lenders/${l.slug}`} className="hover-lift block h-full rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-card transition hover:border-brand/40 hover:shadow-pop">
              <ProviderLogo name={l.name} logoUrl={l.logoUrl} decorative />
              <h2 className="mt-3 font-display text-lg font-bold text-navy dark:text-white">{l.name}</h2>
              {l.description && <p className="mt-1 line-clamp-2 text-sm text-muted">{l.description}</p>}
              <p className="mt-3 text-xs text-muted">{l.productCount} product{l.productCount === 1 ? '' : 's'}: {l.categories.map((c) => c.name).join(', ')}</p>
            </Link></li>))}</ul>}
      </div>
    </Container>
  );
}

export function LenderDetail() {
  const { slug = '' } = useParams();
  const q = useQuery({ queryKey: dk.lender(slug), queryFn: () => getLender(slug), retry: false });
  if (q.isLoading) return <Container className="py-10"><Skeleton className="mb-4 h-9 w-1/2" /><Skeleton className="h-40" /></Container>;
  if (q.error instanceof ApiError && q.error.status === 404) return <Container className="py-16"><Seo title="Lender not found" robots="noindex, nofollow" /><EmptyState title="We could not find that lender" action={<Link to="/lenders" className="text-brand underline">All lenders</Link>} /></Container>;
  if (q.isError || !q.data) return <Container className="py-16"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Container>;
  const l = q.data;
  const path = `/lenders/${l.slug}`;
  const el = l.eligibility;
  const categoryKey = l.rates[0]?.category.key;
  return (
    <Container className="py-10">
      <Seo title={`${l.name}: products, rates and contact`} description={`${l.name} on Fincaploan: ${l.products.length} listed product${l.products.length === 1 ? '' : 's'}, advertised rate ranges with verification dates, eligibility summary, customer care and grievance contacts.`} canonical={path}
        jsonLd={compact([breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Lenders', path: '/lenders' }, { name: l.name, path }]), organizationLd({ name: l.name, legalName: l.legalName, websiteUrl: l.websiteUrl, path, phone: l.customerCare.phone, email: l.customerCare.email }), faqLd(l.faqs), ...l.products.slice(0, 5).map(financialProductLd)])} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Lenders', to: '/lenders' }, { name: l.name }]} />
      <div className="flex items-center gap-4"><ProviderLogo name={l.name} logoUrl={l.logoUrl} size="lg" decorative /><h1 className="min-w-0 font-display text-4xl font-extrabold sm:text-5xl">{l.name}</h1></div>
      {l.legalName !== l.name && <p className="text-sm text-muted">{l.legalName}</p>}
      {l.description && <p className="mt-3 max-w-3xl text-muted">{l.description}</p>}
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        {l.rbiLicenceNo && <span>RBI registration: {l.rbiLicenceNo}</span>}{l.irdaiRegNo && <span>IRDAI registration: {l.irdaiRegNo}</span>}
        {l.websiteUrl && <a className="inline-flex items-center gap-1 underline" href={l.websiteUrl} rel="noopener noreferrer nofollow" target="_blank"><Globe className="size-3.5" aria-hidden />Official website</a>}
      </div>

      <section className="mt-8" aria-labelledby="rates-h">
        <h2 id="rates-h" className="text-xl font-bold">Rates</h2>
        <UpdatedOn date={l.updatedOn} label="Data last verified" />
        {l.rates.length === 0 ? <p className="mt-2 text-sm text-muted">No loan rates are listed for this provider.</p> : (
          <div className="mt-3 overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <caption className="sr-only">Advertised interest rate range by category</caption>
              <thead className="bg-surface-blue text-xs text-muted"><tr><th scope="col" className="p-3">Category</th><th scope="col" className="p-3">Advertised rate range</th><th scope="col" className="p-3">Products</th><th scope="col" className="p-3">Updated on</th></tr></thead>
              <tbody>{l.rates.map((r) => (
                <tr key={r.category.key} className="border-t border-line"><th scope="row" className="p-3 font-semibold"><Link className="u-link text-brand" to={`/loans/${r.category.key}`}>{r.category.name}</Link></th><td className="p-3">{rateRange(r.minRateBps, r.maxRateBps)}</td><td className="p-3">{r.productCount}</td><td className="p-3">{r.updatedOn ? new Date(r.updatedOn).toLocaleDateString('en-IN') : '—'}</td></tr>
              ))}</tbody>
            </table>
          </div>)}
      </section>

      <section className="mt-8" aria-labelledby="prod-h"><h2 id="prod-h" className="mb-3 text-xl font-bold">Products</h2><ProductTable products={l.products} caption={`${l.name} products`} /></section>

      <section className="mt-8" aria-labelledby="elig-h">
        <h2 id="elig-h" className="text-xl font-bold">Eligibility summary</h2>
        <Card className="mt-3 grid grid-cols-1 gap-3 p-5 text-sm sm:grid-cols-2">
          <p><span className="text-muted">Age: </span>{el.minAge != null || el.maxAge != null ? `${el.minAge ?? '?'} to ${el.maxAge ?? '?'} years` : 'Varies by product'}</p>
          <p><span className="text-muted">Minimum monthly income: </span>{el.minMonthlyIncomeMinor ? formatPaiseCompact(el.minMonthlyIncomeMinor) : 'Varies by product'}</p>
          <p><span className="text-muted">Minimum credit score: </span>{el.minCreditScore ?? 'Varies by product'}</p>
          <p><span className="text-muted">Employment: </span>{el.employmentTypes.length ? el.employmentTypes.join(', ') : 'Varies by product'}</p>
          <p className="text-xs text-muted sm:col-span-2">{el.note}</p>
        </Card>
      </section>

      <section className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2" aria-label="Contact">
        <Card className="p-5 sm:p-6"><h2 className="text-lg font-bold">Customer care</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {l.customerCare.phone && <li className="flex items-center gap-2"><Phone className="size-4 text-brand" aria-hidden /><a className="underline" href={`tel:${l.customerCare.phone}`}>{l.customerCare.phone}</a></li>}
            {l.customerCare.email && <li className="flex items-center gap-2"><Mail className="size-4 text-brand" aria-hidden /><a className="underline" href={`mailto:${l.customerCare.email}`}>{l.customerCare.email}</a></li>}
            {l.customerCare.url && <li className="flex items-center gap-2"><Globe className="size-4 text-brand" aria-hidden /><a className="underline" href={l.customerCare.url} rel="noopener noreferrer nofollow" target="_blank">Customer care page</a></li>}
            {!l.customerCare.phone && !l.customerCare.email && !l.customerCare.url && <li className="text-muted">Not provided yet. Use the provider’s official website.</li>}
          </ul></Card>
        <Card className="p-5 sm:p-6"><h2 className="flex items-center gap-2 text-lg font-bold"><ShieldAlert className="size-5 text-brand" aria-hidden />Grievance officer</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {l.grievanceOfficer.name && <li>{l.grievanceOfficer.name}</li>}
            {l.grievanceOfficer.email && <li><a className="underline" href={`mailto:${l.grievanceOfficer.email}`}>{l.grievanceOfficer.email}</a></li>}
            {l.grievanceOfficer.phone && <li><a className="underline" href={`tel:${l.grievanceOfficer.phone}`}>{l.grievanceOfficer.phone}</a></li>}
            {!l.grievanceOfficer.name && !l.grievanceOfficer.email && !l.grievanceOfficer.phone && <li className="text-muted">Not provided yet. Check the provider’s official website.</li>}
          </ul></Card>
      </section>

      <EditorialBlock e={l.editorial} />
      <Faqs faqs={l.faqs} />
      <CalcLinks category={categoryKey} />
      <div className="mt-8"><Notice>{l.notice} Fincaploan is not a lender or insurer, and this page is general information, not a recommendation.</Notice></div>
    </Container>
  );
}
