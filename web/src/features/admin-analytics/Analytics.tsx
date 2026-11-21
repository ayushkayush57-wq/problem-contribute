import { useQuery } from '@tanstack/react-query';
import { Card, EmptyState, Skeleton, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { PageHeader } from '@/components/admin/kit';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatNumber, titleCase } from '@/lib/formatting';
import { fetchFunnel, fetchQuality, fetchTop, qk, type Split } from './api';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const DEFAULTS = {
  from: iso(new Date(Date.now() - 29 * 86_400_000)),
  to: iso(new Date()),
  source: '',
  category: '',
};
const SLUG = /^[A-Za-z0-9_-]{0,40}$/;

function SplitTable({ title, rows, cols }: { title: string; rows: Split[]; cols: string[] }) {
  return (
    <Card className="min-w-0 overflow-x-auto p-0">
      <table className="w-full min-w-[420px] text-left text-sm">
        <caption className="px-4 py-3 text-left font-display text-base font-bold text-ink">
          {title}
        </caption>
        <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-semibold">
              Value
            </th>
            {cols.map((c) => (
              <th key={c} scope="col" className="px-2 py-2 text-right">
                {titleCase(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line tabular-nums [&_tr:hover]:bg-surface-alt">
          {rows.length === 0 ? (
            <tr>
              <td className="px-4 py-3 text-muted" colSpan={cols.length + 1}>
                No data
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.key}>
                <td className="px-4 py-2">{r.key}</td>
                {cols.map((c) => (
                  <td key={c} className="px-2 py-2 text-right">
                    {formatNumber(r.counts[c] ?? 0)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </Card>
  );
}

export default function Analytics() {
  const f = useUrlFilters(DEFAULTS);
  const bad =
    !SLUG.test(f.values.source) || !SLUG.test(f.values.category) || f.values.from > f.values.to;
  const params = {
    from: new Date(`${f.values.from}T00:00:00Z`).toISOString(),
    to: new Date(`${f.values.to}T23:59:59Z`).toISOString(),
    source: f.values.source || undefined,
    category: f.values.category || undefined,
  };
  const funnel = useQuery({
    queryKey: qk.funnel(params),
    queryFn: () => fetchFunnel(params),
    enabled: !bad,
  });
  const top = useQuery({
    queryKey: qk.top(params),
    queryFn: () => fetchTop({ from: params.from, to: params.to }),
    enabled: !bad,
  });
  const quality = useQuery({
    queryKey: qk.quality(params),
    queryFn: () => fetchQuality({ from: params.from, to: params.to }),
    enabled: !bad,
  });
  const first = funnel.data?.steps[0]?.sessions ?? 0;
  return (
    <>
      <PageHeader
        title="Analytics"
        description="Funnel from consented anonymous sessions (privacy-safe events), plus lead quality per lender from the operational tables."
      />
      <form
        className="mb-6 flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-card sm:p-4"
        onSubmit={(e) => e.preventDefault()}
        aria-label="Filters"
      >
        <TextField
          label="From"
          type="date"
          value={f.values.from}
          onChange={(e) => f.set({ from: e.target.value })}
          wrapperClassName="w-44"
        />
        <TextField
          label="To"
          type="date"
          value={f.values.to}
          onChange={(e) => f.set({ to: e.target.value })}
          wrapperClassName="w-44"
        />
        <TextField
          label="Source"
          placeholder="e.g. seo"
          value={f.values.source}
          onChange={(e) => f.set({ source: e.target.value.trim() })}
          wrapperClassName="w-40"
          error={SLUG.test(f.values.source) ? undefined : 'Letters, digits, - _'}
        />
        <TextField
          label="Category"
          placeholder="e.g. personal_loan"
          value={f.values.category}
          onChange={(e) => f.set({ category: e.target.value.trim() })}
          wrapperClassName="w-48"
          error={SLUG.test(f.values.category) ? undefined : 'Letters, digits, - _'}
        />
      </form>
      {bad && (
        <p role="alert" className="mb-4 text-sm text-danger">
          Check the filters: the start date must not be after the end date.
        </p>
      )}
      {funnel.isPending && !bad && (
        <div role="status" aria-label="Loading" className="space-y-3">
          <Skeleton className="h-10" />
          <Skeleton className="h-40" />
        </div>
      )}
      {funnel.isError && (
        <ErrorState error={funnel.error} onRetry={() => void funnel.refetch()} compact />
      )}
      {funnel.data && (
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <h2 className="font-display text-lg font-bold text-ink">Funnel (distinct sessions)</h2>
            {first === 0 ? (
              <EmptyState
                title="No events in this range"
                body="Events appear after visitors accept analytics cookies."
              />
            ) : (
              <ol className="mt-4 space-y-3">
                {funnel.data.steps.map((s) => (
                  <li key={s.step}>
                    <div className="flex justify-between text-sm">
                      <span className="font-medium">{titleCase(s.step)}</span>
                      <span>
                        {formatNumber(s.sessions)}
                        {s.pctOfFirst !== null && (
                          <span className="text-muted"> · {s.pctOfFirst}% of visits</span>
                        )}
                      </span>
                    </div>
                    <div
                      className="mt-1 h-3 overflow-hidden rounded-full bg-surface-blue"
                      role="img"
                      aria-label={`${titleCase(s.step)}: ${s.sessions} sessions`}
                    >
                      <div
                        className="h-3 rounded-full bg-grad-brand transition-[width] duration-700 motion-reduce:transition-none"
                        style={{ width: `${Math.max(2, s.pctOfFirst ?? 0)}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-4 text-xs text-muted">{funnel.data.definitions.sessions}</p>
          </Card>
          <Card className="min-w-0 overflow-x-auto p-0">
            <table className="w-full min-w-[480px] text-left text-sm">
              <caption className="px-4 py-3 text-left font-display text-base font-bold text-ink">
                Drop-off between steps
              </caption>
              <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">
                    From
                  </th>
                  <th scope="col">To</th>
                  <th scope="col" className="text-right">
                    Sessions lost
                  </th>
                  <th scope="col" className="px-4 text-right">
                    Drop
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums [&_tr:hover]:bg-surface-alt">
                {funnel.data.dropOff.map((d) => (
                  <tr key={d.to}>
                    <td className="px-4 py-2">{titleCase(d.from)}</td>
                    <td>{titleCase(d.to)}</td>
                    <td className="text-right">{formatNumber(d.lost)}</td>
                    <td className="px-4 text-right">
                      {d.dropPct === null ? '—' : `${d.dropPct}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <SplitTable
              title="By source"
              rows={funnel.data.bySource}
              cols={['visit', 'product_view', 'eligibility_start', 'application_submit']}
            />
            <SplitTable
              title="By category"
              rows={funnel.data.byCategory}
              cols={['visit', 'product_view', 'eligibility_start', 'application_submit']}
            />
          </div>
          <Card className="min-w-0 overflow-x-auto p-0">
            <table className="w-full min-w-[420px] text-left text-sm">
              <caption className="px-4 py-3 text-left font-display text-base font-bold text-ink">
                By day
              </caption>
              <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">
                    Day
                  </th>
                  <th scope="col" className="text-right">
                    Visits
                  </th>
                  <th scope="col" className="text-right">
                    Eligibility started
                  </th>
                  <th scope="col" className="px-4 text-right">
                    Applications
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums [&_tr:hover]:bg-surface-alt">
                {funnel.data.byDay.map((d) => (
                  <tr key={d.day}>
                    <td className="px-4 py-2">{d.day}</td>
                    <td className="text-right">{d.counts.visit ?? 0}</td>
                    <td className="text-right">{d.counts.eligibility_start ?? 0}</td>
                    <td className="px-4 text-right">{d.counts.application_submit ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        {top.data && (
          <SplitTable
            title="Top lenders (sessions)"
            rows={top.data.lenders}
            cols={['offer_view', 'offer_select', 'application_submit', 'disbursal']}
          />
        )}
        {top.data && (
          <SplitTable
            title="Top products (sessions)"
            rows={top.data.products}
            cols={['product_view', 'offer_select', 'application_submit', 'disbursal']}
          />
        )}
      </div>
      <Card className="mt-6 min-w-0 overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-left text-sm">
          <caption className="px-4 py-3 text-left font-display text-base font-bold text-ink">
            Lead quality per lender (from partner submissions)
          </caption>
          <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-semibold">
                Lender
              </th>
              <th scope="col" className="text-right">
                Received
              </th>
              <th scope="col" className="text-right">
                Accepted
              </th>
              <th scope="col" className="text-right">
                Sanctioned
              </th>
              <th scope="col" className="text-right">
                Disbursed
              </th>
              <th scope="col" className="text-right">
                Rejected
              </th>
              <th scope="col" className="px-4 text-right">
                Acceptance
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums [&_tr:hover]:bg-surface-alt">
            {quality.data?.length === 0 ? (
              <tr>
                <td className="px-4 py-3 text-muted" colSpan={7}>
                  No leads were sent to partners in this range.
                </td>
              </tr>
            ) : (
              quality.data?.map((r) => (
                <tr key={r.partner}>
                  <td className="px-4 py-2">{r.partner}</td>
                  <td className="text-right">{r.received}</td>
                  <td className="text-right">{r.accepted}</td>
                  <td className="text-right">{r.sanctioned}</td>
                  <td className="text-right">{r.disbursed}</td>
                  <td className="text-right">{r.rejected}</td>
                  <td className="px-4 text-right">
                    {r.acceptancePct === null ? '—' : `${r.acceptancePct}%`}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}
