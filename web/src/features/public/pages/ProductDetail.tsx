import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, CheckCircle2, FileText, Info } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/feedback/feedback';
import { quoteVerticalFor } from '@/features/insurance/components/QuoteEntry';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ApiError, post } from '@/lib/api/client';
import { formatBps, formatDate, formatPaise } from '@/lib/formatting';
import { getProduct, listProducts, pk } from '../api';
import { FaqAccordion } from '../components/Accordion';
import { CompareButton } from '../components/CompareButton';
import { ProductCard } from '../components/ProductCard';
import { SaveButton } from '../components/SaveButton';
import { Seo } from '../components/Seo';
import { Breadcrumbs, Container, Disclosure } from '../components/ui';
import { amountRange, feeRange, rateRange, tenureText } from '../components/productFormat';
import { categoryPath } from '../categories';
import { rupeesToMinor } from '../filters';
import type { InsuranceDetails, LoanDetails, PublicProduct } from '../types';
import RequestCallback from '@/components/public/RequestCallback';
import { aggregateRatingLd, getReviews, QaSection, ReviewsSection, rq } from '../components/ReviewsQa';

const Section = ({ title, children }: { title: string; children: ReactNode }) => <section className="rounded-2xl border border-line bg-surface p-6 shadow-card"><h2 className="mb-4 text-xl font-bold">{title}</h2>{children}</section>;
function Rows({ rows }: { rows: [string, string | null | undefined][] }) {
  const r = rows.filter((x): x is [string, string] => !!x[1]);
  if (!r.length) return <p className="text-sm text-muted">Not supplied by the provider.</p>;
  return <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">{r.map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="font-semibold text-navy">{v}</dd></div>)}</dl>;
}
const List = ({ items }: { items: string[] }) => <ul className="space-y-2">{items.map((b, i) => <li key={i} className="flex gap-2 text-sm"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-accent-deep" aria-hidden />{b}</li>)}</ul>;
const human = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function MiniEmi({ loan }: { loan: LoanDetails }) {
  const minAmt = loan.minAmountMinor ? Math.round(Number(loan.minAmountMinor) / 100) : null;
  const [amount, setAmount] = useState(minAmt ? String(minAmt) : '');
  const [tenure, setTenure] = useState(loan.minTenureMonths ? String(loan.minTenureMonths) : '');
  const rate = loan.minRateBps;
  const [d, setD] = useState({ amount, tenure });
  useEffect(() => { const t = setTimeout(() => setD({ amount, tenure }), 400); return () => clearTimeout(t); }, [amount, tenure]);
  const principal = rupeesToMinor(d.amount); const months = Number(d.tenure);
  const ok = rate !== null && principal !== undefined && principal > 0 && Number.isInteger(months) && months >= 1 && months <= 480;
  const q = useQuery({
    queryKey: ['public', 'emi', principal, rate, months], enabled: ok,
    queryFn: () => post<{ emiMinor: number; totalInterestMinor: number; totalPayableMinor: number }>('/calculators/emi', { principalMinor: principal, rateBps: rate, tenureMonths: months }),
  });
  if (rate === null) return null;
  const href = `/calculators/emi?amount=${encodeURIComponent(d.amount)}&rate=${rate / 100}&tenure=${encodeURIComponent(d.tenure)}`;
  return (
    <Card className="p-5">
      <h2 className="text-base font-bold">Quick EMI estimate</h2>
      <p className="mt-1 text-xs text-muted">Uses this provider's lowest listed rate ({formatBps(rate)}). Your actual rate may be higher.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-xs font-medium text-navy">Amount (₹)<input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line px-2 text-sm" /></label>
        <label className="text-xs font-medium text-navy">Months<input inputMode="numeric" value={tenure} onChange={(e) => setTenure(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line px-2 text-sm" /></label>
      </div>
      <div className="mt-3 min-h-14 rounded-xl bg-surface-blue p-3 text-sm" aria-live="polite">
        {!ok ? <span className="text-muted">Enter an amount and tenure.</span> : q.isLoading ? <Skeleton className="h-8" /> : q.isError ? <span className="text-danger">Estimate unavailable right now.</span> : q.data && (
          <><span className="text-xs text-muted">Estimated EMI</span><div className="text-xl font-extrabold text-navy">{formatPaise(q.data.emiMinor)}<span className="text-xs font-medium text-muted"> / month</span></div>
          <div className="text-xs text-muted">Total interest {formatPaise(q.data.totalInterestMinor)}</div></>)}
      </div>
      <Link to={href} className="u-link mt-3 inline-block text-sm font-semibold text-brand">Open full EMI calculator</Link>
    </Card>
  );
}

function LoanBody({ l, p }: { l: LoanDetails; p: PublicProduct }) {
  return (<>
    <Section title="Rates, amount and tenure"><Rows rows={[['Interest rate p.a.', rateRange(l)], ['APR', l.aprBps === null ? null : formatBps(l.aprBps)], ['Loan amount', amountRange(l.minAmountMinor, l.maxAmountMinor)], ['Tenure', tenureText(l.minTenureMonths, l.maxTenureMonths)], ['Repayment', l.repaymentFrequency ? human(l.repaymentFrequency) : null], ['Loan type', human(l.loanType)]]} /></Section>
    <Section title="Eligibility"><Rows rows={[['Age', l.minAge !== null || l.maxAge !== null ? `${l.minAge ?? '-'} to ${l.maxAge ?? '-'} years` : null], ['Employment', l.employmentTypes.length ? l.employmentTypes.map(human).join(', ') : null], ['Minimum monthly income', l.minMonthlyIncomeMinor ? formatPaise(l.minMonthlyIncomeMinor) : null], ['Available in', l.supportedCities.length ? l.supportedCities.join(', ') : 'Not restricted to specific cities (as listed)']]} />{l.eligibilityNotes && <p className="mt-4 whitespace-pre-line text-sm">{l.eligibilityNotes}</p>}</Section>
    <Section title="Fees and charges"><Rows rows={[['Processing fee', feeRange(l)], ['Other charges', l.otherCharges], ['Prepayment', l.prepaymentTerms], ['Foreclosure', l.foreclosureTerms]]} /></Section>
    {p.documentsRequired.length > 0 && <Documents docs={p.documentsRequired} />}
  </>);
}
function InsBody({ i, p }: { i: InsuranceDetails; p: PublicProduct }) {
  const addOns = i.addOns.map((a) => typeof a === 'string' ? a : a && typeof a === 'object' && 'name' in a ? String((a as { name: unknown }).name) : null).filter((x): x is string => !!x);
  return (<>
    <Section title="Cover and terms"><Rows rows={[['Policy type', human(i.policyType)], ['Cover', amountRange(i.minCoverMinor, i.maxCoverMinor)], ['Entry age', i.minEntryAge !== null || i.maxEntryAge !== null ? `${i.minEntryAge ?? '-'} to ${i.maxEntryAge ?? '-'} years` : null], ['Policy term', tenureText(i.minTermYears, i.maxTermYears, 'years')], ['Premium frequency', i.premiumFrequencies.length ? i.premiumFrequencies.map(human).join(', ') : null], ['Waiting period', i.waitingPeriodDays === null ? null : `${i.waitingPeriodDays} days`], ['Co-pay', i.copayPercent === null ? null : `${i.copayPercent}%`], ['Deductible', i.deductibleMinor ? formatPaise(i.deductibleMinor) : null], ['Room rent limit', i.roomRentLimit]]} />
      {i.premiumNote && <p className="mt-4 rounded-lg bg-surface-blue p-3 text-sm"><strong>Premium (indicative, not a quote):</strong> {i.premiumNote}</p>}</Section>
    {addOns.length > 0 && <Section title="Add-ons"><List items={addOns} /></Section>}
    {i.exclusions.length > 0 && <Section title="Exclusions"><List items={i.exclusions} /></Section>}
    {(i.claimProcess || i.renewalTerms) && <Section title="Claims and renewal"><Rows rows={[['Claim process', i.claimProcess], ['Renewal', i.renewalTerms]]} /></Section>}
    {p.documentsRequired.length > 0 && <Documents docs={p.documentsRequired} />}
  </>);
}
const Documents = ({ docs }: { docs: string[] }) => <Section title="Documents required"><ul className="grid gap-2 sm:grid-cols-2">{docs.map((d) => <li key={d} className="flex items-center gap-2 text-sm"><FileText className="size-4 text-brand" aria-hidden />{human(d)}</li>)}</ul></Section>;

export default function ProductDetail() {
  const slug = useParams().slug ?? '';
  const q = useQuery({ queryKey: pk.product(slug), queryFn: () => getProduct(slug), retry: false });
  const reviewsForLd = useQuery({ queryKey: rq.reviews(slug, 5), queryFn: () => getReviews(slug, 5), enabled: !!q.data, retry: false });
  const related = useQuery({ queryKey: ['public', 'related', q.data?.category.key], enabled: !!q.data, queryFn: () => listProducts({ category: q.data!.category.key, pageSize: 5 }) });

  if (q.isLoading) return <Container className="py-10"><Skeleton className="mb-4 h-10 w-1/2" /><Skeleton className="h-64" /></Container>;
  if (q.error instanceof ApiError && q.error.status === 404) return <Container className="py-16"><Seo title="Product not found" robots="noindex, nofollow" /><EmptyState title="This product is not available" body="It may have been withdrawn or is not currently listed." action={<Link to="/products" className="text-brand underline">Browse all products</Link>} /></Container>;
  if (q.isError || !q.data) return <Container className="py-16"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Container>;
  const p = q.data;
  const cat = { key: p.category.key, vertical: p.category.vertical };
  const ratingLd = aggregateRatingLd(p.name, reviewsForLd.data?.summary);
  const others = (related.data?.items ?? []).filter((r) => r.slug !== p.slug).slice(0, 3);
  const ld: unknown[] = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: window.location.origin + '/' }, { '@type': 'ListItem', position: 2, name: p.category.name, item: window.location.origin + categoryPath(cat) }, { '@type': 'ListItem', position: 3, name: p.name }] }];
  if (ratingLd) ld.push(ratingLd);
  if (p.faqs.length) ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: p.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });

  return (
    <Container className="py-8">
      <Seo title={p.seo.title ?? p.name} description={p.seo.description ?? p.summary} canonical={`/products/${p.slug}`} jsonLd={ld} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: p.category.name, to: categoryPath(cat) }, { name: p.name }]} />
      <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <header className="pub-enter">
            <Badge tone={p.category.vertical === 'INSURANCE' ? 'info' : 'neutral'}>{p.category.name}</Badge>
            <h1 className="mt-2 text-3xl font-extrabold sm:text-4xl">{p.name}</h1>
            <p className="mt-1 text-muted">Provided by <strong className="text-navy">{p.provider.name}</strong></p>
            {p.summary && <p className="mt-4 max-w-3xl text-lg">{p.summary}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2"><SaveButton slug={p.slug} label /><CompareButton product={p} /></div>
          </header>
          {p.benefits.length > 0 && <Section title="Key benefits"><List items={p.benefits} /></Section>}
          {p.description && <Section title="About this product"><p className="whitespace-pre-line text-sm leading-relaxed">{p.description}</p></Section>}
          {p.loan ? <LoanBody l={p.loan} p={p} /> : p.insurance ? <InsBody i={p.insurance} p={p} /> : p.documentsRequired.length > 0 && <Documents docs={p.documentsRequired} />}
          {p.attributes.length > 0 && <Section title={p.loan || p.insurance ? 'More details' : 'Details'}><Rows rows={p.attributes.map((a): [string, string] => [human(a.key), a.value === null ? '' : `${typeof a.value === 'boolean' ? (a.value ? 'Yes' : 'No') : String(a.value)}${a.unit ? ` ${a.unit}` : ''}`])} /></Section>}
          {p.faqs.length > 0 && <section><h2 className="mb-3 text-xl font-bold">Frequently asked questions</h2><FaqAccordion items={p.faqs.map((f, i) => ({ id: String(i), q: f.q, a: f.a }))} /></section>}
          <ReviewsSection slug={p.slug} />
          <QaSection slug={p.slug} />
          {p.disclaimers.length > 0 && <Section title="Disclaimers"><ul className="list-disc space-y-2 pl-5 text-sm">{p.disclaimers.map((d, i) => <li key={i}>{d}</li>)}</ul></Section>}
          <Disclosure><Info className="mr-1 inline size-3.5" aria-hidden />{p.notice}{p.dataSource && <> Data source: {p.dataSource}.</>}{p.lastVerifiedAt && <> Last verified {formatDate(p.lastVerifiedAt)}.</>}</Disclosure>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <p className="text-sm text-muted">Interested in this product?</p>
            <Link to={`/enquire/${p.slug}`} className="mt-3 flex h-12 items-center justify-center rounded-xl bg-gradient-to-r from-accent to-accent-deep px-5 font-semibold text-white shadow-card transition hover:brightness-105">{p.loan ? 'Check eligibility' : 'Enquire'}</Link>
            {p.insurance && quoteVerticalFor(p.insurance.policyType, p.category.key) && <Link to={`/insurance/quote/${quoteVerticalFor(p.insurance.policyType, p.category.key)}`} className="mt-3 flex h-12 items-center justify-center rounded-xl border border-brand px-5 font-semibold text-brand hover:bg-surface-blue">Get a personalised quote</Link>}
            <p className="mt-3 text-xs text-muted">Sending an enquiry shares your details with us and the provider. It does not guarantee approval.</p>
            {p.lastVerifiedAt && <p className="mt-3 flex items-center gap-1 text-xs text-muted"><BadgeCheck className="size-4" aria-hidden />Last verified {formatDate(p.lastVerifiedAt)}</p>}
          </Card>
          <Card className="p-5"><p className="text-sm font-semibold text-navy">Prefer to talk?</p><RequestCallback className="mt-2 w-full" productSlug={p.slug} topic={p.category.vertical === 'INSURANCE' ? 'INSURANCE_ENQUIRY' : 'LOAN_ENQUIRY'} /></Card>
          {p.loan && <MiniEmi loan={p.loan} />}
        </aside>
      </div>
      {others.length > 0 && <section className="mt-12"><h2 className="mb-4 text-2xl font-bold">More in {p.category.name}</h2><ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{others.map((r) => <li key={r.slug}><ProductCard product={r} /></li>)}</ul></section>}
    </Container>
  );
}
