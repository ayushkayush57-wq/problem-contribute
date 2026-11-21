import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card } from '@/components/ui/primitives';
import { formatPaise } from '@/lib/formatting';
import { fetchBalance, fetchCampaigns, fetchSummary, qk } from '../api';
import { defaultRange, funnelData, rangeError, rangeToQuery } from '../logic';
import { CountUp, PortalHeader, QueryView } from '../ui';
import { Link } from 'react-router-dom';

const DEF_LABELS: Record<string, string> = {
  raw: 'Raw clicks',
  valid: 'Valid clicks',
  uniqueConsentedVisitors: 'Unique consented visitors',
  attributedLeads: 'Attributed leads',
  conversions: 'Conversions',
  source: 'Source',
};

export default function Dashboard() {
  const [range, setRange] = useState(() => defaultRange());
  const [campaignId, setCampaignId] = useState('');
  const err = rangeError(range.from, range.to);
  const params = { ...rangeToQuery(range.from, range.to), campaignId: campaignId || undefined };
  const summary = useQuery({
    queryKey: qk.summary(params),
    queryFn: () => fetchSummary(params),
    enabled: !err,
  });
  const balance = useQuery({ queryKey: qk.balance, queryFn: fetchBalance });
  const campaigns = useQuery({ queryKey: qk.campaigns, queryFn: fetchCampaigns });
  const s = summary.data;
  const kpis = s
    ? [
        { label: 'Valid clicks', v: s.clicks.valid },
        { label: 'Raw clicks', v: s.clicks.raw },
        { label: 'Unique consented visitors', v: s.clicks.uniqueConsentedVisitors },
        { label: 'Attributed leads', v: s.attributedLeads },
        { label: 'Suspected bot clicks', v: s.clicks.suspectedBot },
      ]
    : [];
  const fd = funnelData(s);
  return (
    <>
      <PortalHeader
        title="Dashboard"
        description="Performance counts for your tracking links. Money is shown under balance and commissions."
      />
      <Card className="mb-6 flex flex-wrap items-end gap-3 p-4 sm:p-5">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          From
          <input
            type="date"
            value={range.from}
            max={range.to}
            onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          To
          <input
            type="date"
            value={range.to}
            min={range.from}
            onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          Campaign
          <select
            value={campaignId}
            onChange={(e) => setCampaignId(e.target.value)}
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink"
          >
            <option value="">All campaigns</option>
            {campaigns.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {err && (
          <p role="alert" className="text-sm text-danger">
            {err}
          </p>
        )}
        <p className="text-xs text-muted">
          Times in UTC. Campaign list shows currently open campaigns.
        </p>
      </Card>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card className="relative min-w-0 overflow-hidden p-5">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-accent" />
          <p className="text-sm font-medium text-muted">Payable balance</p>
          {balance.isPending ? (
            <div className="skeleton mt-2 h-8 w-32" />
          ) : balance.isError ? (
            <p className="mt-2 text-sm text-danger">Unavailable</p>
          ) : (
            <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-navy">
              {formatPaise(balance.data.payableMinor, { decimals: true })}
            </p>
          )}
          <Link
            to="/portal/payouts"
            className="mt-1 inline-block text-sm text-brand hover:underline"
          >
            Balance &amp; payouts
          </Link>
        </Card>
        <Card className="relative min-w-0 overflow-hidden p-5">
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-gold" />
          <p className="text-sm font-medium text-muted">Confirmed, in hold period</p>
          {balance.isPending ? (
            <div className="skeleton mt-2 h-8 w-32" />
          ) : balance.isError ? (
            <p className="mt-2 text-sm text-danger">Unavailable</p>
          ) : (
            <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-navy">
              {formatPaise(balance.data.confirmedHeldMinor, { decimals: true })}
            </p>
          )}
          <p className="mt-1 text-xs text-muted">Becomes payable after the hold period.</p>
        </Card>
      </div>

      {!err && (
        <QueryView q={summary} rows={4}>
          {s && (
            <>
              <section
                aria-label="Key figures"
                className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {kpis.map((k) => (
                  <Card
                    key={k.label}
                    className="relative min-w-0 overflow-hidden p-5 transition-transform hover:-translate-y-0.5 motion-reduce:transition-none"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-1 bg-grad-brand"
                    />
                    <p className="text-sm font-medium text-muted">{k.label}</p>
                    <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-navy">
                      <CountUp value={k.v} />
                    </p>
                  </Card>
                ))}
              </section>
              <Card className="mb-6 p-5 sm:p-6">
                <h2 className="font-display text-lg font-bold text-navy">Conversion funnel</h2>
                <p className="mb-3 text-sm text-muted">
                  Conversions by type and outcome: valid, rejected, reversed.
                </p>
                <div
                  className="h-72 w-full"
                  role="img"
                  aria-label="Stacked bar chart of valid, rejected and reversed conversions by type. The same numbers are in the table below."
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={fd} margin={{ left: 0, right: 8 }}>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--border)"
                      />
                      <XAxis
                        dataKey="type"
                        tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                        stroke="var(--border)"
                        interval={0}
                      />
                      <YAxis
                        allowDecimals={false}
                        width={36}
                        tick={{ fill: 'var(--text-muted)' }}
                        stroke="var(--border)"
                      />
                      <Tooltip
                        cursor={{ fill: 'var(--surface-blue)' }}
                        contentStyle={{
                          background: 'var(--surface)',
                          border: '1px solid var(--border)',
                          borderRadius: 12,
                          color: 'var(--text)',
                        }}
                      />
                      <Legend />
                      <Bar
                        dataKey="valid"
                        name="Valid"
                        stackId="a"
                        fill="var(--brand-green-deep)"
                        isAnimationActive={false}
                      />
                      <Bar
                        dataKey="rejected"
                        name="Rejected"
                        stackId="a"
                        fill="var(--brand-gold)"
                        isAnimationActive={false}
                      />
                      <Bar
                        dataKey="reversed"
                        name="Reversed"
                        stackId="a"
                        fill="var(--danger)"
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <caption className="sr-only">Conversions by type</caption>
                    <thead className="sticky top-0 bg-surface-alt text-xs uppercase tracking-wide text-muted">
                      <tr>
                        <th scope="col" className="py-1">
                          Type
                        </th>
                        <th scope="col">Valid</th>
                        <th scope="col">Rejected</th>
                        <th scope="col">Reversed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {fd.map((r) => (
                        <tr key={r.type}>
                          <th scope="row" className="py-1.5 font-medium">
                            {r.type}
                          </th>
                          <td>{r.valid}</td>
                          <td>{r.rejected}</td>
                          <td>{r.reversed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card className="p-5 sm:p-6">
                <h2 className="font-display text-lg font-bold text-navy">
                  What these numbers mean
                </h2>
                <dl className="mt-3 space-y-3 text-sm">
                  {Object.entries(s.definitions).map(([k, v]) => (
                    <div key={k}>
                      <dt className="font-semibold text-navy">{DEF_LABELS[k] ?? k}</dt>
                      <dd className="text-ink">{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs text-muted">
                  Range {new Date(s.range.from).toISOString().slice(0, 10)} to{' '}
                  {new Date(s.range.to).toISOString().slice(0, 10)} ({s.range.timeZone}).
                </p>
              </Card>
            </>
          )}
        </QueryView>
      )}
    </>
  );
}
