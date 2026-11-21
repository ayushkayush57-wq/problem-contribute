import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Headset, SlidersHorizontal } from 'lucide-react';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/feedback';
import { ApiError } from '@/lib/api/client';
import { formatPaise } from '@/lib/formatting';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container, Disclosure } from '@/features/public/components/ui';
import { getResults, qk } from './api';
import { CompareTray, MAX_COMPARE } from './components/CompareTray';
import { FiltersPanel } from './components/FiltersPanel';
import { PlanCard } from './components/PlanCard';
import { SelectDialog } from './components/SelectDialog';
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  defaultSelected,
  filtersFromParams,
  filtersToParams,
} from './lib';
import { loadToken } from './storage';
import { VERTICAL_DEFS } from './verticals';
import { isVertical, type Quote, type ResultFilters, type Selection } from './types';

export default function ResultsPage() {
  const { vertical, publicId } = useParams();
  if (!isVertical(vertical) || !publicId) return <Navigate to="/insurance" replace />;
  return <Results vertical={vertical} publicId={publicId} />;
}

function Results({
  vertical,
  publicId,
}: {
  vertical: keyof typeof VERTICAL_DEFS;
  publicId: string;
}) {
  const def = VERTICAL_DEFS[vertical];
  const [sp, setSp] = useSearchParams();
  // local state is the source of truth so controls respond instantly; the URL mirrors it for sharing/reload
  const [filters, setFiltersLocal] = useState<ResultFilters>(() => filtersFromParams(sp));
  const token = loadToken(publicId);
  const [addOns, setAddOns] = useState<Map<string, ReadonlySet<string>>>(new Map());
  const [compared, setCompared] = useState<Quote[]>([]);
  const [target, setTarget] = useState<{ quote: Quote | null } | null>(null);
  const [done, setDone] = useState<Selection | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const doneHeading = useRef<HTMLHeadingElement>(null);

  const q = useQuery({
    queryKey: qk.results(publicId, filters),
    queryFn: () => getResults(publicId, token!, filters),
    enabled: !!token,
    placeholderData: keepPreviousData,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    refetchInterval: (query) => (query.state.data?.status === 'PENDING' ? 1000 : false),
  });
  const data = q.data;
  useEffect(() => {
    if (done) doneHeading.current?.focus();
  }, [done]);

  const setFilters = (f: ResultFilters) => {
    setFiltersLocal(f);
    setSp(filtersToParams(f), { replace: true });
  };
  const selectedFor = (x: Quote): ReadonlySet<string> => addOns.get(x.id) ?? defaultSelected(x);
  const toggleAddOn = (x: Quote, key: string) => {
    const s = new Set(selectedFor(x));
    if (s.has(key)) s.delete(key);
    else s.add(key);
    setAddOns(new Map(addOns).set(x.id, s));
  };
  const toggleCompare = (x: Quote) =>
    setCompared((c) =>
      c.some((y) => y.id === x.id)
        ? c.filter((y) => y.id !== x.id)
        : c.length < MAX_COMPARE
          ? [...c, x]
          : c,
    );
  const newQuote = (
    <Link className="font-medium text-brand underline" to={`/insurance/quote/${vertical}`}>
      start a new quote
    </Link>
  );

  const shell = (children: React.ReactNode) => (
    <Container className="py-8 sm:py-10">
      <Seo title={`${def.title}: your quotes`} robots="noindex, nofollow" />
      <Breadcrumbs
        items={[
          { name: 'Home', to: '/' },
          { name: 'Insurance', to: '/insurance' },
          { name: def.title, to: `/insurance/quote/${vertical}` },
          { name: 'Quotes' },
        ]}
      />
      {children}
    </Container>
  );

  if (!token || (q.error instanceof ApiError && q.error.status === 404))
    return shell(
      <EmptyState
        title="We cannot open this quote"
        body="Quote links work only in the browser where the quote was created, and only while the quote is valid. You can start again in a minute."
        action={
          <Button asChild>
            <Link to={`/insurance/quote/${vertical}`}>Start a new quote</Link>
          </Button>
        }
      />,
    );
  if (q.isLoading)
    return shell(
      <div aria-busy="true" aria-label="Loading quotes" className="space-y-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
      </div>,
    );
  if (q.isError || !data)
    return shell(<ErrorState error={q.error} onRetry={() => void q.refetch()} />);

  if (done)
    return shell(
      <Card
        className="mx-auto max-w-2xl rounded-3xl p-6 text-center shadow-pop sm:p-10"
        role="status"
      >
        <span
          className="mx-auto grid size-20 place-items-center rounded-full bg-surface-green"
          aria-hidden="true"
        >
          <CheckCircle2 className="size-12 text-accent-deep" />
        </span>
        <h1 ref={doneHeading} tabIndex={-1} className="mt-3 text-2xl font-extrabold outline-none">
          {done.advisor ? 'Advisor call requested' : 'Request received'}
        </h1>
        <p className="mt-2 text-sm text-muted">Your reference</p>
        <p
          className="mt-1 select-all font-mono text-lg font-bold text-navy"
          data-testid="reference"
        >
          {done.reference}
        </p>
        {done.quote && (
          <div className="mx-auto mt-4 max-w-md rounded-2xl bg-surface-blue p-4 text-left text-sm">
            <p className="font-semibold text-navy">
              {done.quote.insurer}: {done.quote.planName}
            </p>
            <p>
              {formatPaise(done.quote.totalPremiumMinor)} per year incl. GST{' '}
              {done.simulated && <Badge tone="warning">Simulated quote</Badge>}
            </p>
          </div>
        )}
        <div className="mx-auto mt-6 max-w-md text-left text-sm">
          <p className="font-semibold text-navy">What happens next</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            {done.whatNext.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ol>
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button variant="outline" onClick={() => setDone(null)}>
            Back to quotes
          </Button>
          <Button asChild className="glow-btn rounded-full">
            <Link to="/insurance">Keep browsing</Link>
          </Button>
        </div>
        <p className="mt-4 text-xs text-muted">{data.disclosures.solicitation}</p>
      </Card>,
    );

  const pending = data.status === 'PENDING';
  const n = activeFilterCount(filters);
  const failed = data.insurers.filter((i) => i.state === 'FAILED');
  const other = data.insurers.filter((i) => i.state === 'DECLINED' || i.state === 'REFERRED');

  return shell(
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-extrabold sm:text-4xl">
            {def.title}: your quotes
          </h1>
          <p
            className="mt-1 text-sm text-muted"
            role="status"
            aria-live="polite"
            data-testid="progress-text"
          >
            {data.progress.responded} of {data.progress.total} insurers responded
            {pending ? '...' : ''}
          </p>
        </div>
        <Button variant="outline" onClick={() => setTarget({ quote: null })}>
          <Headset className="size-4" aria-hidden />
          Talk to an advisor
        </Button>
      </div>
      <div
        className="mt-4 h-2.5 overflow-hidden rounded-full bg-surface-blue"
        role="progressbar"
        aria-label="Insurers responded"
        aria-valuemin={0}
        aria-valuemax={data.progress.total}
        aria-valuenow={data.progress.responded}
      >
        <div
          className="h-full bg-grad-brand transition-[width]"
          style={{
            width: `${data.progress.total ? (100 * data.progress.responded) / data.progress.total : 0}%`,
          }}
        />
      </div>

      {data.disclosures.simulated && (
        <p
          className="mt-4 rounded-xl border border-gold/40 bg-surface-gold p-3 text-sm text-warning dark:text-amber-300"
          data-testid="sim-banner"
        >
          <Badge tone="warning">Simulated quote</Badge> {data.disclosures.simulated}
        </p>
      )}
      {(failed.length > 0 || other.length > 0) && !pending && (
        <ul className="mt-3 space-y-1 text-sm text-muted" aria-label="Insurers without a quote">
          {failed.map((i) => (
            <li key={i.id}>
              {i.name}: {i.message ?? 'did not respond'}. Results from other insurers are shown.
            </li>
          ))}
          {other.map((i) => (
            <li key={i.id}>
              {i.name}: {i.state === 'DECLINED' ? 'declined to quote' : 'needs manual underwriting'}
              {i.message ? ` (${i.message})` : ''}.
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[280px_1fr]">
        <div>
          <Button
            variant="outline"
            className="mb-3 w-full lg:hidden"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((o) => !o)}
          >
            <SlidersHorizontal className="size-4" aria-hidden />
            Filters and sort{n > 0 ? ` (${n})` : ''}
          </Button>
          <Card
            className={`rounded-2xl p-4 lg:sticky lg:top-24 ${filtersOpen ? '' : 'hidden'} lg:block`}
          >
            <FiltersPanel
              vertical={vertical}
              insurers={data.insurers}
              value={filters}
              onChange={setFilters}
              onClear={() => setFilters({ ...DEFAULT_FILTERS, sort: filters.sort })}
            />
          </Card>
        </div>
        <section aria-label="Plans" className="min-w-0 space-y-4 pb-24">
          {data.quotes.length === 0 ? (
            pending ? (
              <div aria-busy="true" className="space-y-3">
                <Skeleton className="h-44" />
                <Skeleton className="h-44" />
              </div>
            ) : data.status === 'FAILED' || data.totalQuotes === 0 ? (
              <EmptyState
                title="We could not get a quote right now"
                body="No insurer returned a price for these details. You can change your answers, or talk to an advisor."
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button asChild variant="outline">
                      <Link to={`/insurance/quote/${vertical}`}>Change details</Link>
                    </Button>
                    <Button onClick={() => setTarget({ quote: null })}>Talk to an advisor</Button>
                  </div>
                }
              />
            ) : data.status === 'EXPIRED' ? (
              <EmptyState
                title="This quote has expired"
                body="Premiums are valid for a limited time."
                action={
                  <Button asChild>
                    <Link to={`/insurance/quote/${vertical}`}>Get fresh quotes</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                title="No plans match your filters"
                body="Try removing a filter."
                action={
                  <Button
                    variant="outline"
                    onClick={() => setFilters({ ...DEFAULT_FILTERS, sort: filters.sort })}
                  >
                    Clear filters
                  </Button>
                }
              />
            )
          ) : (
            <>
              <p className="text-sm text-muted" data-testid="result-count">
                Showing {data.quotes.length} of {data.totalQuotes} plan
                {data.totalQuotes === 1 ? '' : 's'}. {data.disclosures.solicitation}
              </p>
              <ul className="space-y-4">
                {data.quotes.map((x) => (
                  <li key={x.id}>
                    <PlanCard
                      quote={x}
                      vertical={vertical}
                      addOns={selectedFor(x)}
                      onToggleAddOn={(k) => toggleAddOn(x, k)}
                      compared={compared.some((y) => y.id === x.id)}
                      compareFull={compared.length >= MAX_COMPARE}
                      onToggleCompare={() => toggleCompare(x)}
                      onContinue={() => setTarget({ quote: x })}
                    />
                  </li>
                ))}
              </ul>
              {data.status === 'EXPIRED' && (
                <p className="text-sm text-muted">These quotes have expired. {newQuote}.</p>
              )}
            </>
          )}
          <Disclosure>
            {data.ranking.note} Premiums are annual and include GST. Insurer-specific disclosures,
            brochures and policy wording are on each plan's detail page. Nothing on this page is an
            offer, an approval or a guarantee of cover.
          </Disclosure>
        </section>
      </div>

      <CompareTray
        quotes={compared}
        addOns={addOns}
        onRemove={(id) => setCompared((c) => c.filter((y) => y.id !== id))}
        onClear={() => setCompared([])}
      />
      {target && (
        <SelectDialog
          open
          publicId={publicId}
          token={token}
          quote={target.quote}
          addOns={target.quote ? selectedFor(target.quote) : new Set()}
          onClose={() => setTarget(null)}
          onDone={(s) => {
            setTarget(null);
            setDone(s);
          }}
        />
      )}
    </>,
  );
}
