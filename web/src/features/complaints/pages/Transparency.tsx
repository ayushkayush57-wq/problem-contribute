import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '@/components/feedback/feedback';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { formatDate } from '@/lib/formatting';
import { ck, getTransparency, type StatBlock } from '../api';

const hours = (h: number | null) =>
  h == null ? 'Not yet available' : h >= 48 ? `${(h / 24).toFixed(1)} days` : `${h} hours`;
const pct = (p: number | null) => (p == null ? 'Not yet available' : `${p}%`);

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <Card className="p-4">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-extrabold text-ink sm:text-3xl">{value}</dd>
    </Card>
  );
}

function Table({
  caption,
  first,
  rows,
}: {
  caption: string;
  first: string;
  rows: (StatBlock & { key: string; name: string })[];
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
      <table className="w-full min-w-[34rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
          <tr>
            <th scope="col" className="p-3">
              {first}
            </th>
            <th scope="col" className="p-3 text-right">
              Received
            </th>
            <th scope="col" className="p-3 text-right">
              Resolved
            </th>
            <th scope="col" className="p-3 text-right">
              Average time to resolve
            </th>
            <th scope="col" className="p-3 text-right">
              Resolved on time
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="p-3 font-medium">
                {r.name}
              </th>
              <td className="p-3 text-right">{r.opened}</td>
              <td className="p-3 text-right">{r.resolved}</td>
              <td className="p-3 text-right">{hours(r.avgResolutionHours)}</td>
              <td className="p-3 text-right">{pct(r.withinSlaPercent)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Transparency() {
  const q = useQuery({ queryKey: ck.transparency, queryFn: getTransparency });
  const d = q.data;
  return (
    <Container className="max-w-4xl py-10">
      <Seo
        title="Complaints transparency"
        description="How many complaints Fincaploan receives, how long they take to resolve and how many are resolved on time. Aggregate figures only."
        canonical="/complaints/transparency"
      />
      <Breadcrumbs
        items={[
          { name: 'Home', to: '/' },
          { name: 'Complaints', to: '/complaints' },
          { name: 'Transparency' },
        ]}
      />
      <h1 className="mt-4 font-display text-3xl font-extrabold sm:text-4xl">
        Complaints transparency
      </h1>
      <p className="mt-3 max-w-2xl text-muted">
        These figures are totals across all customers for the last 12 months. They never include
        anything about an individual customer or complaint. A complaint counts as resolved when we
        have sent our final response (including when we could not uphold it).
      </p>
      {q.isLoading ? (
        <div
          className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-4"
          role="status"
          aria-label="Loading"
        >
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : q.isError ? (
        <div className="mt-6">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </div>
      ) : (
        d && (
          <>
            <p className="mt-4 text-xs text-muted">
              Period {formatDate(d.period.from)} to {formatDate(d.period.to)}
              {d.updatedAt ? ` · updated ${formatDate(d.updatedAt, true)}` : ''} · our target is to
              resolve within {Math.round(d.slaHours / 24)} days.
            </p>
            {d.totals.opened === 0 && d.totals.currentlyOpen === 0 ? (
              <div className="mt-6">
                <EmptyState
                  title="No complaints recorded yet"
                  body="Figures appear here once complaints have been received and the daily summary has run."
                />
              </div>
            ) : (
              <>
                <dl className="mt-6 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
                  <Tile label="Received" value={d.totals.opened} />
                  <Tile label="Resolved" value={d.totals.resolved} />
                  <Tile
                    label="Average time to resolve"
                    value={hours(d.totals.avgResolutionHours)}
                  />
                  <Tile label="Resolved on time" value={pct(d.totals.withinSlaPercent)} />
                  <Tile label="Open right now" value={d.totals.currentlyOpen} />
                  <Tile label="Open and overdue" value={d.totals.currentlyOverdue} />
                  <Tile
                    label="Satisfaction (1 to 5)"
                    value={d.totals.avgSatisfaction ?? 'Not yet available'}
                  />
                  <Tile label="Satisfaction ratings" value={d.totals.satisfactionResponses} />
                </dl>
                <h2 className="mb-3 mt-8 text-xl font-bold">By category</h2>
                <Table
                  caption="Complaints by category"
                  first="Category"
                  rows={d.byCategory.map((c) => ({ ...c, key: c.category, name: c.label }))}
                />
                <h2 className="mb-3 mt-8 text-xl font-bold">By month</h2>
                <Table
                  caption="Complaints by month"
                  first="Month"
                  rows={d.byMonth.map((m) => ({ ...m, key: m.month, name: m.month }))}
                />
              </>
            )}
          </>
        )
      )}
    </Container>
  );
}
