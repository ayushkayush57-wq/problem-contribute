import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, CheckCircle2, FileText, Info } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/feedback/feedback';
import { quoteVerticalFor } from '@/features/insurance/components/QuoteEntry';
import { useQuoteAvailability } from '@/features/insurance/useQuoteAvailability';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ApiError, post } from '@/lib/api/client';
import { formatBps, formatDate, formatPaise } from '@/lib/formatting';
import { getCategories, getProduct, listProducts, pk } from '../api';
import { FaqAccordion } from '../components/Accordion';
import { CompareButton } from '../components/CompareButton';
import { ProductCard } from '../components/ProductCard';
import { CategoryArt, ProviderLogo } from '../components/ProviderLogo';
import { SaveButton } from '../components/SaveButton';
import { Seo } from '../components/Seo';
import { Breadcrumbs, Container, Disclosure } from '../components/ui';
import { amountRange, feeRange, rateRange, tenureText } from '../components/productFormat';
import {
  CategoryDetailRows,
  CostIllustrationCard,
  CsrBlock,
  DisclosureLinks,
  Facts,
  FeesTable,
  LenderBlock,
  Panel,
  RateSlabTable,
  RidersTable,
  StaleWarning,
  TrustNote,
} from '../components/ProductSections';
import { categoryPath } from '../categories';
import { rupeesToMinor } from '../filters';
import { slugForCategoryKey } from '../../journeys/eligibility/config';
import type { CategoryField, InsuranceDetails, LoanDetails, PublicProduct } from '../types';
import RequestCallback from '@/components/public/RequestCallback';
import { ApplyHandoff } from '../apply/ApplyHandoff';
import {
  aggregateRatingLd,
  getReviews,
  QaSection,
  ReviewsSection,
  rq,
} from '../components/ReviewsQa';

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="rounded-3xl border border-line bg-surface p-6 shadow-card sm:p-8">
    <h2 className="mb-5 flex items-center gap-3 text-xl font-extrabold tracking-tight text-navy">
      <span className="h-6 w-1 shrink-0 rounded-full bg-grad-brand" aria-hidden="true" />
      {title}
    </h2>
    {children}
  </section>
);
function Rows({ rows }: { rows: [string, string | null | undefined][] }) {
  const r = rows.filter((x): x is [string, string] => !!x[1]);
  if (!r.length) return <p className="text-sm text-muted">Not supplied by the provider.</p>;
  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {r.map(([k, v]) => (
        <div key={k} className="min-w-0 rounded-2xl bg-surface-alt px-4 py-3">
          <dt className="text-xs font-medium text-muted">{k}</dt>
          <dd className="font-semibold text-navy">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
const List = ({ items }: { items: string[] }) => (
  <ul className="space-y-2">
    {items.map((b, i) => (
      <li key={i} className="flex gap-3 text-sm leading-relaxed">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-accent-deep" aria-hidden />
        {b}
      </li>
    ))}
  </ul>
);
const human = (s: string) =>
  s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());

function MiniEmi({ loan }: { loan: LoanDetails }) {
  const minAmt = loan.minAmountMinor ? Math.round(Number(loan.minAmountMinor) / 100) : null;
  const [amount, setAmount] = useState(minAmt ? String(minAmt) : '');
  const [tenure, setTenure] = useState(loan.minTenureMonths ? String(loan.minTenureMonths) : '');
  const rate = loan.minRateBps;
  const [d, setD] = useState({ amount, tenure });
  useEffect(() => {
    const t = setTimeout(() => setD({ amount, tenure }), 400);
    return () => clearTimeout(t);
  }, [amount, tenure]);
  const principal = rupeesToMinor(d.amount);
  const months = Number(d.tenure);
  const ok =
    rate !== null &&
    principal !== undefined &&
    principal > 0 &&
    Number.isInteger(months) &&
    months >= 1 &&
    months <= 480;
  const q = useQuery({
    queryKey: ['public', 'emi', principal, rate, months],
    enabled: ok,
    queryFn: () =>
      post<{ emiMinor: number; totalInterestMinor: number; totalPayableMinor: number }>(
        '/calculators/emi',
        { principalMinor: principal, rateBps: rate, tenureMonths: months },
      ),
  });
  if (rate === null) return null;
  const href = `/calculators/emi?amount=${encodeURIComponent(d.amount)}&rate=${rate / 100}&tenure=${encodeURIComponent(d.tenure)}`;
  return (
    <Card className="rounded-3xl p-5">
      <h2 className="text-base font-bold">Quick EMI estimate</h2>
      <p className="mt-1 text-xs text-muted">
        Uses this provider's lowest listed rate ({formatBps(rate)}). Your actual rate may be higher.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-xs font-medium text-navy">
          Amount (₹)
          <input
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
          />
        </label>
        <label className="text-xs font-medium text-navy">
          Months
          <input
            inputMode="numeric"
            value={tenure}
            onChange={(e) => setTenure(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
          />
        </label>
      </div>
      <div className="mt-3 min-h-14 rounded-2xl bg-surface-blue p-4 text-sm" aria-live="polite">
        {!ok ? (
          <span className="text-muted">Enter an amount and tenure.</span>
        ) : q.isLoading ? (
          <Skeleton className="h-8" />
        ) : q.isError ? (
          <span className="text-danger">Estimate unavailable right now.</span>
        ) : (
          q.data && (
            <>
              <span className="text-xs text-muted">Estimated EMI</span>
              <div className="text-xl font-extrabold text-navy">
                {formatPaise(q.data.emiMinor)}
                <span className="text-xs font-medium text-muted"> / month</span>
              </div>
              <div className="text-xs text-muted">
                Total interest {formatPaise(q.data.totalInterestMinor)}
              </div>
            </>
          )
        )}
      </div>
      <Link to={href} className="u-link mt-3 inline-block text-sm font-semibold text-brand">
        Open full EMI calculator
      </Link>
    </Card>
  );
}

const yesNo = (v: boolean | null | undefined): string | null =>
  v === null || v === undefined ? null : v ? 'Yes' : 'No';
const years = (a: number | null | undefined, b: number | null | undefined, unit = 'years') =>
  a != null || b != null ? `${a ?? '-'} to ${b ?? '-'} ${unit}` : null;
const hours = (h: number | null | undefined) =>
  h == null
    ? null
    : h % 24 === 0 && h >= 24
      ? `${h / 24} day${h === 24 ? '' : 's'}`
      : `${h} hour${h === 1 ? '' : 's'}`;
const pct = (bps: number | null | undefined) => (bps == null ? null : formatBps(bps));

function LoanBody({
  l,
  p,
  fields,
}: {
  l: LoanDetails;
  p: PublicProduct;
  fields: CategoryField[] | undefined;
}) {
  const apr = l.aprBps ?? null;
  const aprRange =
    l.aprMinBps != null || l.aprMaxBps != null
      ? `${l.aprMinBps != null ? formatBps(l.aprMinBps) : '-'} to ${l.aprMaxBps != null ? formatBps(l.aprMaxBps) : '-'}`
      : null;
  const fees = p.fees ?? [];
  const slabs = p.rateSlabs ?? [];
  const elig: [string, string | null | undefined][] = [
    ['Age', years(l.minAge, l.maxAge)],
    ['Age at maturity', years(l.minAgeAtMaturity, l.maxAgeAtMaturity)],
    ['Employment', l.employmentTypes.length ? l.employmentTypes.map(human).join(', ') : null],
    ['Employer categories', l.employerCategories?.length ? l.employerCategories.join(', ') : null],
    [
      'Minimum monthly income',
      l.minMonthlyIncomeMinor ? formatPaise(l.minMonthlyIncomeMinor) : null,
    ],
    [
      'Minimum credit score',
      l.minCreditScore != null ? String(l.minCreditScore) : (l.minScoreBand ?? null),
    ],
    [
      'Work experience',
      l.minWorkExperienceMonths != null ? `${l.minWorkExperienceMonths} months` : null,
    ],
    [
      'Business vintage',
      l.minBusinessVintageMonths != null ? `${l.minBusinessVintageMonths} months` : null,
    ],
    ['Minimum annual turnover', l.minTurnoverMinor ? formatPaise(l.minTurnoverMinor) : null],
    [
      'Available in',
      l.supportedCities.length
        ? l.supportedCities.join(', ')
        : 'Not restricted to specific cities (as listed)',
    ],
  ];
  return (
    <>
      <Panel title="Rates, amount and tenure" id="rates">
        <Facts
          rows={[
            ['Interest rate p.a.', rateRange(l)],
            ['Rate type', l.rateType ? human(l.rateType) : null],
            [
              'Benchmark',
              l.benchmark
                ? `${l.benchmark}${l.spreadBps != null ? ` + ${formatBps(l.spreadBps)}` : ''}`
                : null,
            ],
            ['APR (including fees)', apr !== null ? formatBps(apr) : aprRange],
            ['Loan amount', amountRange(l.minAmountMinor, l.maxAmountMinor)],
            ['Tenure', tenureText(l.minTenureMonths, l.maxTenureMonths)],
            ['Maximum loan-to-value', pct(l.maxLtvBps)],
            ['Moratorium', l.moratoriumMonths != null ? `${l.moratoriumMonths} months` : null],
            ['Repayment', l.repaymentFrequency ? human(l.repaymentFrequency) : null],
            ['Loan type', human(l.loanType)],
          ]}
        />
        {apr === null && !aprRange && (
          <p className="mt-3 text-sm text-muted">
            APR (the yearly cost including fees) has not been supplied. Ask the lender for the
            all-in cost in the Key Fact Statement.
          </p>
        )}
      </Panel>
      {p.costIllustration && (
        <Panel title="What it could cost: an indicative illustration" id="cost">
          <CostIllustrationCard ill={p.costIllustration} aprBps={apr} />
        </Panel>
      )}
      {slabs.length > 0 && (
        <Panel
          title="Indicative rates by profile"
          id="slabs"
          note="Rates depend on your credit profile and the lender's approval. Your actual rate may be different."
        >
          <RateSlabTable slabs={slabs} />
        </Panel>
      )}
      <Panel
        title="Fees and charges"
        id="fees"
        note={fees.length ? 'GST is charged on top where shown.' : undefined}
      >
        <FeesTable fees={fees} />
        {(l.otherCharges ||
          l.prepaymentTerms ||
          l.foreclosureTerms ||
          l.partPaymentRules ||
          l.prepaymentPolicy ||
          l.foreclosureChargeBps != null) && (
          <div className="mt-4">
            <Facts
              hideMissing
              rows={[
                ['Prepayment policy', l.prepaymentPolicy ? human(l.prepaymentPolicy) : null],
                ['Foreclosure charge', pct(l.foreclosureChargeBps)],
                ['Prepayment', l.prepaymentTerms],
                ['Foreclosure', l.foreclosureTerms],
                ['Part-payment', l.partPaymentRules],
                ['Other charges', l.otherCharges],
              ]}
            />
          </div>
        )}
        {fees.length === 0 && feeRange(l) && (
          <p className="mt-3 text-sm">
            Processing fee (summary): <strong>{feeRange(l)}</strong>
          </p>
        )}
      </Panel>
      <Panel title="Eligibility" id="eligibility">
        <Facts rows={elig} />
        {l.eligibilityNotes && (
          <p className="mt-4 whitespace-pre-line text-sm">{l.eligibilityNotes}</p>
        )}
        <p className="mt-3 text-xs text-muted">
          This is the lender's published eligibility. Meeting it does not guarantee approval.
        </p>
      </Panel>
      <Panel title="How it works" id="process">
        <Facts
          hideMissing
          rows={[
            ['Fully digital process', yesNo(l.digitalProcess)],
            ['Instant approval', yesNo(l.instant)],
            ['Pre-approved offers', yesNo(l.preApprovedAvailable)],
            ['Decision time', hours(l.expectedTatHours)],
            ['Disbursal time', hours(l.disbursalHours)],
            ['Top-up available', yesNo(l.topUpAvailable)],
            ['Balance transfer accepted', yesNo(l.balanceTransferEligible)],
          ]}
        />
      </Panel>
      {(fields ?? []).some((f) => f.target === 'categoryDetails') && (
        <Panel title="Details for this type of loan" id="details">
          <CategoryDetailRows details={l.categoryDetails} fields={fields} />
        </Panel>
      )}
      {p.documentsRequired.length > 0 && <Documents docs={p.documentsRequired} />}
      <Panel title="Lender disclosures" id="disclosures">
        <DisclosureLinks
          links={[
            { label: 'Key Fact Statement (KFS)', href: l.kfsUrl },
            { label: 'Sample loan agreement', href: l.sampleAgreementUrl },
          ]}
        />
      </Panel>
    </>
  );
}

const addOnLabel = (a: unknown): string | null =>
  typeof a === 'string'
    ? a
    : a && typeof a === 'object'
      ? String(
          (a as { label?: unknown; name?: unknown }).label ?? (a as { name?: unknown }).name ?? '',
        ) || null
      : null;

function InsBody({
  i,
  p,
  fields,
}: {
  i: InsuranceDetails;
  p: PublicProduct;
  fields: CategoryField[] | undefined;
}) {
  const addOns = i.addOns.map(addOnLabel).filter((x): x is string => !!x);
  const riders = p.riders ?? [];
  const premium = i.premiumFromMinor
    ? `${formatPaise(i.premiumFromMinor)} onwards (indicative, not a quote)`
    : null;
  return (
    <>
      <Panel title="Cover and terms" id="cover">
        <Facts
          rows={[
            ['Policy type', human(i.policyType)],
            ['IRDAI UIN', i.uin ?? null],
            ['Cover', amountRange(i.minCoverMinor, i.maxCoverMinor)],
            ['Entry age', years(i.minEntryAge, i.maxEntryAge)],
            ['Policy term', tenureText(i.minTermYears, i.maxTermYears, 'years')],
            [
              'Premium payment terms',
              i.premiumPaymentTerms?.length ? `${i.premiumPaymentTerms.join(', ')} years` : null,
            ],
            [
              'Payout options',
              i.payoutOptions?.length ? i.payoutOptions.map(human).join(', ') : null,
            ],
            [
              'Premium frequency',
              i.premiumFrequencies.length ? i.premiumFrequencies.map(human).join(', ') : null,
            ],
            ['Free-look period', i.freeLookDays != null ? `${i.freeLookDays} days` : null],
            [
              'Renewability',
              i.lifelongRenewal === true
                ? 'Lifelong renewal'
                : i.lifelongRenewal === false
                  ? 'Not lifelong'
                  : null,
            ],
          ]}
        />
        {(premium || i.premiumNote) && (
          <p className="mt-4 rounded-lg bg-surface-blue p-3 text-sm">
            <strong>Premium (indicative, not a quote):</strong> {premium ?? i.premiumNote}
            {premium && i.premiumNote ? ` ${i.premiumNote}` : ''}
            {i.premiumSource ? (
              <>
                {' '}
                Source: {i.premiumSource}
                {i.premiumAsOf ? `, as of ${formatDate(i.premiumAsOf)}` : ''}.
              </>
            ) : null}
          </p>
        )}
      </Panel>
      <Panel title="Claims record" id="claims">
        <CsrBlock product={p} />
      </Panel>
      <Panel title="Network and benefits" id="benefits">
        <Facts
          rows={[
            [
              'Network hospitals (cashless)',
              i.networkHospitalCount != null
                ? i.networkHospitalCount.toLocaleString('en-IN')
                : null,
            ],
            [
              'Network garages (cashless)',
              i.networkGarageCount != null ? i.networkGarageCount.toLocaleString('en-IN') : null,
            ],
            ['Room rent limit', i.roomRentLimit ?? i.roomRentLimitText ?? null],
            ['Co-pay', i.copayPercent === null ? null : `${i.copayPercent}%`],
            ['Deductible', i.deductibleMinor ? formatPaise(i.deductibleMinor) : null],
            [
              'Initial waiting period',
              i.waitingPeriodDays === null ? null : `${i.waitingPeriodDays} days`,
            ],
            ['Pre-hospitalisation', i.preHospDays != null ? `${i.preHospDays} days` : null],
            ['Post-hospitalisation', i.postHospDays != null ? `${i.postHospDays} days` : null],
            ['Day-care procedures', i.dayCareCount != null ? String(i.dayCareCount) : null],
            ['Restoration of sum insured', yesNo(i.restorationBenefit)],
            ['No-claim bonus', pct(i.noClaimBonusBps ?? i.ncbBps)],
            ['AYUSH treatment', yesNo(i.ayushCovered)],
            ['OPD cover', yesNo(i.opdCovered)],
            ['Maternity cover', yesNo(i.maternityCovered)],
            ['Zero depreciation', yesNo(i.zeroDepAvailable)],
            [
              'IDV range',
              i.idvMinMinor || i.idvMaxMinor
                ? amountRange(i.idvMinMinor ?? null, i.idvMaxMinor ?? null)
                : null,
            ],
            ['Trip type', i.tripType ? human(i.tripType) : null],
            ['Geography', i.geography?.length ? i.geography.join(', ') : null],
          ]}
        />
      </Panel>
      {(fields ?? []).some((f) => f.target === 'categoryDetails') && (
        <Panel title="Waiting periods and plan details" id="details">
          <CategoryDetailRows details={i.categoryDetails} fields={fields} />
        </Panel>
      )}
      {riders.length > 0 && (
        <Panel title="Riders" id="riders">
          <RidersTable riders={riders} />
        </Panel>
      )}
      {addOns.length > 0 && (
        <Section title="Add-ons">
          <List items={addOns} />
        </Section>
      )}
      {i.exclusions.length > 0 && (
        <Section title="Exclusions">
          <List items={i.exclusions} />
        </Section>
      )}
      {(i.claimProcess || i.renewalTerms) && (
        <Section title="Claims and renewal">
          <Rows
            rows={[
              ['Claim process', i.claimProcess],
              ['Renewal', i.renewalTerms],
            ]}
          />
        </Section>
      )}
      {p.documentsRequired.length > 0 && <Documents docs={p.documentsRequired} />}
      <Panel title="Plan documents" id="disclosures">
        <DisclosureLinks
          links={[
            { label: 'Brochure', href: i.brochureUrl },
            { label: 'Policy wording', href: i.policyWordingUrl },
          ]}
        />
      </Panel>
    </>
  );
}
const Documents = ({ docs }: { docs: string[] }) => (
  <Section title="Documents required">
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {docs.map((d) => (
        <li
          key={d}
          className="flex min-w-0 items-center gap-3 rounded-2xl bg-surface-alt px-4 py-3 text-sm"
        >
          <FileText className="size-5 shrink-0 text-brand" aria-hidden />
          {human(d)}
        </li>
      ))}
    </ul>
  </Section>
);

export default function ProductDetail() {
  const slug = useParams().slug ?? '';
  const q = useQuery({ queryKey: pk.product(slug), queryFn: () => getProduct(slug), retry: false });
  const reviewsForLd = useQuery({
    queryKey: rq.reviews(slug, 5),
    queryFn: () => getReviews(slug, 5),
    enabled: !!q.data,
    retry: false,
  });
  const cats = useQuery({ queryKey: pk.categories, queryFn: getCategories, staleTime: 5 * 60_000 });
  const quotes = useQuoteAvailability();
  const related = useQuery({
    queryKey: ['public', 'related', q.data?.category.key],
    enabled: !!q.data,
    queryFn: () => listProducts({ category: q.data!.category.key, pageSize: 5 }),
  });

  if (q.isLoading)
    return (
      <Container className="py-10">
        <Skeleton className="mb-4 h-10 w-1/2" />
        <Skeleton className="h-64" />
      </Container>
    );
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <Container className="py-16">
        <Seo title="Product not found" robots="noindex, nofollow" />
        <EmptyState
          title="This product is not available"
          body="It may have been withdrawn or is not currently listed."
          action={
            <Link to="/products" className="text-brand underline">
              Browse all products
            </Link>
          }
        />
      </Container>
    );
  if (q.isError || !q.data)
    return (
      <Container className="py-16">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Container>
    );
  const p = q.data;
  const cat = { key: p.category.key, vertical: p.category.vertical };
  // older API responses have no enquiry flag: keep the enquiry button for them
  const canEnquire = p.enquiry?.available ?? true;
  const ratingLd = aggregateRatingLd(p.name, reviewsForLd.data?.summary);
  const fields: CategoryField[] | undefined = cats.data?.categories.find(
    (c) => c.key === p.category.key,
  )?.fields;
  const others = (related.data?.items ?? []).filter((r) => r.slug !== p.slug).slice(0, 3);
  const ld: unknown[] = [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: window.location.origin + '/' },
        {
          '@type': 'ListItem',
          position: 2,
          name: p.category.name,
          item: window.location.origin + categoryPath(cat),
        },
        { '@type': 'ListItem', position: 3, name: p.name },
      ],
    },
  ];
  if (ratingLd) ld.push(ratingLd);
  if (p.faqs.length)
    ld.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: p.faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    });

  return (
    <div className="bg-surface-alt/50">
      <div className="bg-grad-hero h-1" aria-hidden="true" />
      <Container className="py-8 pb-16">
        <Seo
          title={p.seo.title ?? p.name}
          description={p.seo.description ?? p.summary}
          canonical={`/products/${p.slug}`}
          jsonLd={ld}
        />
        <Breadcrumbs
          items={[
            { name: 'Home', to: '/' },
            { name: p.category.name, to: categoryPath(cat) },
            { name: p.name },
          ]}
        />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-6">
            <header className="pub-enter relative overflow-hidden rounded-3xl border border-line bg-surface p-6 shadow-card sm:p-8">
              <div
                className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-grad-brand opacity-10 blur-3xl"
                aria-hidden="true"
              />
              <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-6 sm:grid-cols-[minmax(0,1fr)_200px] xl:grid-cols-[minmax(0,1fr)_240px]">
                <CategoryArt
                  categoryKey={p.category.key}
                  vertical={p.category.vertical}
                  eager
                  className="aspect-[2/1] w-full rounded-2xl sm:order-last sm:aspect-square"
                  imgClassName="p-3 sm:p-4"
                />
                <div className="min-w-0">
                  <Badge tone={p.category.vertical === 'INSURANCE' ? 'info' : 'neutral'}>
                    {p.category.name}
                  </Badge>
                  <h1 className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-5xl">
                    {p.name}
                  </h1>
                  <p className="mt-3 flex items-center gap-3 text-muted">
                    <ProviderLogo
                      name={p.provider.name}
                      logoUrl={p.provider.logoUrl}
                      size="sm"
                      decorative
                      className="sm:size-10"
                    />
                    <span>
                      Provided by <strong className="text-navy">{p.provider.name}</strong>
                    </span>
                  </p>
                  {p.summary && (
                    <p className="mt-4 max-w-3xl text-lg leading-relaxed text-muted">
                      {p.summary}
                    </p>
                  )}
                  <div className="mt-6 flex flex-wrap items-center gap-2">
                    <SaveButton slug={p.slug} label />
                    <CompareButton product={p} />
                  </div>
                </div>
              </div>
            </header>
            {p.benefits.length > 0 && (
              <Section title="Key benefits">
                <List items={p.benefits} />
              </Section>
            )}
            {p.description && (
              <Section title="About this product">
                <p className="whitespace-pre-line text-sm leading-relaxed">{p.description}</p>
              </Section>
            )}
            <StaleWarning lastVerifiedAt={p.lastVerifiedAt} />
            {p.loan ? (
              <LoanBody l={p.loan} p={p} fields={fields} />
            ) : p.insurance ? (
              <InsBody i={p.insurance} p={p} fields={fields} />
            ) : (
              p.documentsRequired.length > 0 && <Documents docs={p.documentsRequired} />
            )}
            {p.attributes.length > 0 && (
              <Section title={p.loan || p.insurance ? 'More details' : 'Details'}>
                <Rows
                  rows={p.attributes.map((a): [string, string] => [
                    human(a.key),
                    a.value === null
                      ? ''
                      : `${typeof a.value === 'boolean' ? (a.value ? 'Yes' : 'No') : String(a.value)}${a.unit ? ` ${a.unit}` : ''}`,
                  ])}
                />
              </Section>
            )}
            {p.faqs.length > 0 && (
              <section>
                <h2 className="mb-4 text-xl font-extrabold tracking-tight text-navy">
                  Frequently asked questions
                </h2>
                <FaqAccordion items={p.faqs.map((f, i) => ({ id: String(i), q: f.q, a: f.a }))} />
              </section>
            )}
            <ReviewsSection slug={p.slug} />
            <QaSection slug={p.slug} />
            {p.disclaimers.length > 0 && (
              <Section title="Disclaimers">
                <ul className="list-disc space-y-2 pl-5 text-sm">
                  {p.disclaimers.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              </Section>
            )}
            {(p.loan || p.insurance) && (
              <LenderBlock provider={p.provider} kind={p.category.vertical} />
            )}
            <TrustNote />
            <Disclosure>
              <Info className="mr-1 inline size-3.5" aria-hidden />
              {p.notice}
              {p.dataSource && <> Data source: {p.dataSource}.</>}
              {p.lastVerifiedAt && <> Last verified {formatDate(p.lastVerifiedAt)}.</>}
            </Disclosure>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
            <Card className="rounded-3xl p-6 shadow-pop">
              <p className="text-sm font-medium text-muted">Interested in this product?</p>
              <ApplyHandoff product={p} />
              {canEnquire && (
                <Link
                  to={`/enquire/${p.slug}`}
                  className="mt-3 glow-btn flex h-12 items-center justify-center rounded-full bg-gradient-to-r from-accent to-accent-deep px-5 font-semibold text-white shadow-card transition hover:brightness-105 active:scale-[.98]"
                >
                  {p.loan ? 'Check eligibility' : 'Enquire'}
                </Link>
              )}
              {p.insurance && quotes.available(quoteVerticalFor(p.insurance.policyType, p.category.key)) && (
                <Link
                  to={`/insurance/quote/${quoteVerticalFor(p.insurance.policyType, p.category.key)}`}
                  className="mt-3 flex h-12 items-center justify-center rounded-full border border-brand px-5 font-semibold text-brand transition hover:bg-surface-blue"
                >
                  Get a personalised quote
                </Link>
              )}
              {p.loan && slugForCategoryKey(p.category.key) && (
                <Link
                  to={`/check-eligibility/${slugForCategoryKey(p.category.key)}`}
                  className="mt-3 flex min-h-11 items-center justify-center rounded-full border border-line px-5 py-2 text-center text-sm font-semibold text-navy transition hover:bg-surface-blue"
                >
                  See what you may qualify for (no credit check)
                </Link>
              )}
              <p className="mt-3 text-xs text-muted">
                {canEnquire
                  ? 'Sending an enquiry shares your details with us and the provider. It does not guarantee approval.'
                  : p.insurance
                    ? `You buy on ${p.provider.name}'s official website. Details shown here are taken from its published brochure and policy wording; the insurer decides on acceptance, premium and final terms.`
                    : `You apply on ${p.provider.name}'s official website. Details shown here are taken from its published information; the lender decides on approval and final terms.`}
              </p>
              {p.lastVerifiedAt && (
                <p className="mt-3 flex items-center gap-1 text-xs text-muted">
                  <BadgeCheck className="size-4" aria-hidden />
                  Last verified {formatDate(p.lastVerifiedAt)}
                </p>
              )}
            </Card>
            <Card className="rounded-3xl p-5">
              <p className="text-sm font-semibold text-navy">Prefer to talk?</p>
              <RequestCallback
                className="mt-2 w-full"
                productSlug={p.slug}
                topic={p.category.vertical === 'INSURANCE' ? 'INSURANCE_ENQUIRY' : 'LOAN_ENQUIRY'}
              />
            </Card>
            {p.loan && <MiniEmi loan={p.loan} />}
          </aside>
        </div>
        {others.length > 0 && (
          <section className="mt-12">
            <h2 className="mb-5 text-2xl font-extrabold tracking-tight text-navy">
              More in {p.category.name}
            </h2>
            <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {others.map((r) => (
                <li key={r.slug}>
                  <ProductCard product={r} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </Container>
    </div>
  );
}
