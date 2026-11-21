import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui/primitives';
import { formatNumber } from '@/lib/formatting';
import { fetchDashboard, qk } from '../api';
import { PHeader, QView, Stat, hrs, pct } from '../ui';

const PERIODS = [
  { v: '7', l: 'Last 7 days' },
  { v: '30', l: 'Last 30 days' },
  { v: '90', l: 'Last 90 days' },
];

const periodParams = (days: number) => ({
  from: new Date(Date.now() - days * 86_400_000).toISOString(),
  to: new Date().toISOString(),
});

export default function Dashboard() {
  const [days, setDays] = useState('30');
  const q = useQuery({
    queryKey: qk.dashboard({ days }),
    queryFn: () => fetchDashboard(periodParams(Number(days))),
  });
  const d = q.data;
  return (
    <>
      <PHeader
        title="Dashboard"
        description="Leads routed to you, their progress and your response metrics."
        actions={
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
            Period
            <select
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink"
            >
              {PERIODS.map((p) => (
                <option key={p.v} value={p.v}>
                  {p.l}
                </option>
              ))}
            </select>
          </label>
        }
      />
      <QView q={q} rows={4}>
        {d && (
          <div className="space-y-6">
            <section
              aria-label="Lead funnel"
              className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6"
            >
              <Stat label="Received" value={formatNumber(d.received)} />
              <Stat label="Accepted" value={formatNumber(d.accepted)} />
              <Stat label="In progress" value={formatNumber(d.inProgress)} />
              <Stat label="Sanctioned" value={formatNumber(d.sanctioned)} />
              <Stat label="Disbursed / issued" value={formatNumber(d.disbursed)} />
              <Stat label="Rejected" value={formatNumber(d.rejected)} />
            </section>
            <section
              aria-label="Performance"
              className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5"
            >
              <Stat
                label="Acceptance rate"
                value={pct(d.metrics.acceptanceRatePct)}
                hint="accepted / received"
              />
              <Stat
                label="Sanction rate"
                value={pct(d.metrics.sanctionRatePct)}
                hint="sanctioned / accepted"
              />
              <Stat
                label="Disbursal rate"
                value={pct(d.metrics.disbursalRatePct)}
                hint="disbursed / sanctioned"
              />
              <Stat label="Avg first response" value={hrs(d.metrics.avgFirstResponseHours)} />
              <Stat
                label="Avg decision TAT"
                value={hrs(d.metrics.avgDecisionTatHours)}
                hint={
                  d.slaBreaches ? `${d.slaBreaches} lead(s) with an SLA breach` : 'No SLA breaches'
                }
              />
            </section>
            <Card className="p-5">
              <h2 className="font-display text-lg font-bold text-navy">Rejection reasons</h2>
              {d.rejectionReasons.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No rejections in this period.</p>
              ) : (
                <table className="mt-3 w-full text-sm">
                  <caption className="sr-only">Rejection reasons</caption>
                  <thead className="text-left text-[11px] font-bold uppercase tracking-wider text-muted">
                    <tr>
                      <th scope="col" className="py-2">
                        Reason
                      </th>
                      <th scope="col" className="py-2 text-right">
                        Leads
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.rejectionReasons.map((r) => (
                      <tr key={r.reason}>
                        <td className="py-2">{r.reason}</td>
                        <td className="py-2 text-right">{r.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <p className="text-xs text-muted">{d.definitions.cohort}</p>
          </div>
        )}
      </QView>
    </>
  );
}
