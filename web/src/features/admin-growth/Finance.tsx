import { useQuery, useMutation } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import { DataTable, PageHeader } from '@/components/admin/kit';
import {
  formatDate,
  formatNumber,
  formatPaise,
  formatPaiseCompact,
  titleCase,
} from '@/lib/formatting';
import { K, getLiability, runReconciliation } from './api';
import { Notice, Tile } from './ui';
import { COMMISSION_STATUSES } from './types';

const ISSUE_HELP: Record<string, string> = {
  CONVERSION_WITHOUT_COMMISSION: 'A qualifying valid conversion has no commission.',
  REVERSED_CONVERSION_STILL_PAYABLE: 'A reversed conversion still has payable money.',
  CONFIRMATION_TOTAL_MISMATCH: 'Confirmed commissions do not match ledger confirmations.',
  RELEASE_TOTAL_MISMATCH: 'Hold releases do not match the ledger.',
  PAID_WITHOUT_PROVIDER_CONFIRMATION: 'Marked paid without provider confirmation.',
  RESERVE_MISMATCH: 'Reserved payout funds do not match.',
  PAYOUT_STUCK_PROCESSING: 'Payout in PROCESSING for more than 3 days.',
};

export default function Finance() {
  const q = useQuery({ queryKey: [...K.finance, 'liability'], queryFn: getLiability });
  const rec = useMutation({ mutationFn: runReconciliation, meta: { silent: false } });
  if (q.isLoading) return <PageSpinner />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const l = q.data;
  const d = l.definitions;
  const chart = COMMISSION_STATUSES.filter((s) => l.commissionsByStatus[s]).map((s) => ({
    status: titleCase(s),
    count: l.commissionsByStatus[s]?.count ?? 0,
    amount: l.commissionsByStatus[s]?.amountMinor ?? '0',
  }));
  const r = rec.data;
  return (
    <>
      <PageHeader
        title="Liability & reconciliation"
        description="All figures are computed by the server from the ledger."
        actions={
          <Button variant="outline" size="sm" onClick={() => q.refetch()} loading={q.isFetching}>
            Refresh
          </Button>
        }
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Tile
          label="Estimated (unconfirmed)"
          value={formatPaise(l.estimatedMinor)}
          hint={d.estimated}
        />
        <Tile
          label="Confirmed, held"
          value={formatPaise(l.confirmedHeldMinor)}
          hint={d.confirmedHeld}
        />
        <Tile label="Payable" value={formatPaise(l.payableMinor)} hint={d.payable} />
        <Tile
          label="Payouts in flight"
          value={formatPaise(l.payoutsInFlightMinor)}
          hint={`${formatNumber(l.payoutsInFlightCount)} payout(s). ${d.payoutsInFlight ?? ''}`}
        />
        <Tile
          label="Paid"
          value={formatPaise(l.paidMinor)}
          hint={`${formatNumber(l.paidCount)} payout(s). ${d.paid ?? ''}`}
        />
      </div>
      {d.source && <p className="mt-2 text-xs text-muted">Source: {d.source}</p>}
      <Card className="mt-6 p-5">
        <h2 className="mb-1 font-bold">Commissions by status (count)</h2>
        {chart.length === 0 ? (
          <p className="text-sm text-muted">No commissions yet.</p>
        ) : (
          <>
            <div
              className="h-64"
              role="img"
              aria-label={`Commission counts by status: ${chart.map((c) => `${c.status} ${c.count}`).join(', ')}`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ left: 0, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="status"
                    tick={{ fontSize: 11 }}
                    interval={0}
                    angle={-20}
                    height={60}
                    textAnchor="end"
                  />
                  <YAxis allowDecimals={false} width={40} />
                  <Tooltip formatter={(v) => [String(v), 'Commissions']} />
                  <Bar
                    dataKey="count"
                    fill="#1f6feb"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <table className="mt-3 w-full text-left text-sm">
              <caption className="sr-only">Commissions by status</caption>
              <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th>Status</th>
                  <th className="text-right">Count</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {chart.map((c) => (
                  <tr key={c.status} className="border-t border-line">
                    <td className="py-1.5">{c.status}</td>
                    <td className="text-right">{formatNumber(c.count)}</td>
                    <td className="text-right tabular-nums">
                      {formatPaiseCompact(c.amount)}{' '}
                      <span className="text-xs text-muted">({formatPaise(c.amount)})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Card>
      <section className="mt-8" aria-labelledby="rc">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="rc" className="text-lg font-bold">
              Reconciliation
            </h2>
            <p className="text-sm text-muted">
              Runs heavy queries on the server. It only runs when you press the button; it never
              refreshes by itself.
            </p>
          </div>
          <Button onClick={() => rec.mutate()} loading={rec.isPending}>
            {r ? 'Run again' : 'Run reconciliation'}
          </Button>
        </div>
        {rec.error && <ErrorState compact error={rec.error} onRetry={() => rec.mutate()} />}
        {r && (
          <div className="space-y-3">
            {r.ok ? (
              <Notice title="No issues found">Checked {formatDate(r.checkedAt, true)}.</Notice>
            ) : (
              <Notice tone="warning" title={`${r.issues.length} issue(s) found`}>
                Checked {formatDate(r.checkedAt, true)}.
              </Notice>
            )}
            {r.issues.length > 0 && (
              <DataTable
                caption="Reconciliation issues"
                rows={r.issues}
                rowKey={(i) => `${i.kind}-${i.ref}-${i.detail}`}
                columns={[
                  {
                    key: 'k',
                    header: 'Kind',
                    cell: (i) => (
                      <div>
                        <p className="font-medium">{titleCase(i.kind)}</p>
                        <p className="text-xs text-muted">{ISSUE_HELP[i.kind] ?? ''}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'r',
                    header: 'Reference',
                    cell: (i) => <code className="text-xs">{i.ref}</code>,
                  },
                  { key: 'd', header: 'Detail', cell: (i) => i.detail },
                ]}
              />
            )}
          </div>
        )}
      </section>
    </>
  );
}
