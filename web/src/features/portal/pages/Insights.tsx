import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, EmptyState } from '@/components/ui/primitives';
import { defaultRange, rangeError, rangeToQuery } from '../logic';
import { fetchCreatives, fetchTimeseries, qk } from '../api';
import { CopyButton, PortalHeader, QueryView } from '../ui';

export default function Insights() {
  const [range] = useState(() => defaultRange());
  const err = rangeError(range.from, range.to);
  const params = rangeToQuery(range.from, range.to);
  const ts = useQuery({
    queryKey: qk.timeseries(params),
    queryFn: () => fetchTimeseries(params),
    enabled: !err,
  });
  const cr = useQuery({ queryKey: qk.creatives, queryFn: fetchCreatives });
  const pts = ts.data?.points ?? [];
  return (
    <>
      <PortalHeader
        title="Daily performance & creatives"
        description="Clicks, attributed leads and valid conversions per day (UTC), plus approved creatives for campaigns you joined."
      />
      <QueryView q={ts} rows={2}>
        <Card className="mb-6 p-5 sm:p-6">
          <h2 className="font-display text-lg font-bold text-navy">Last 30 days</h2>
          {pts.length === 0 ? (
            <EmptyState
              title="No activity yet"
              body="Numbers appear once your links receive traffic."
            />
          ) : (
            <>
              <div
                className="mt-3 h-64"
                role="img"
                aria-label="Line chart of daily clicks, leads and conversions; the same data is in the table below"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={pts}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Line
                      type="monotone"
                      dataKey="clicks"
                      name="Valid clicks"
                      stroke="#1d4ed8"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="leads"
                      name="Attributed leads"
                      stroke="#0f766e"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="conversions"
                      name="Valid conversions"
                      stroke="#b45309"
                      strokeDasharray="5 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-medium text-brand">Show as table</summary>
                <table className="mt-2 w-full text-left">
                  <caption className="sr-only">Daily performance</caption>
                  <thead className="sticky top-0 bg-surface-alt text-xs uppercase tracking-wide text-muted">
                    <tr>
                      <th scope="col">Day</th>
                      <th scope="col" className="text-right">
                        Clicks
                      </th>
                      <th scope="col" className="text-right">
                        Leads
                      </th>
                      <th scope="col" className="text-right">
                        Conversions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {pts.map((p) => (
                      <tr key={p.day}>
                        <td className="py-1">{p.day}</td>
                        <td className="text-right">{p.clicks}</td>
                        <td className="text-right">{p.leads}</td>
                        <td className="text-right">{p.conversions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </>
          )}
        </Card>
      </QueryView>
      <h2 className="mb-3 font-display text-lg font-bold text-navy">Creative library</h2>
      <QueryView q={cr} rows={2}>
        {cr.data?.length === 0 ? (
          <EmptyState
            title="No approved creatives"
            body="Approved banners, copy and briefs for your campaigns appear here."
          />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {cr.data?.map((c) => (
              <li key={c.id}>
                <Card className="p-4 text-sm">
                  <p className="text-xs uppercase text-muted">
                    {c.kind} · {c.campaign.name}
                  </p>
                  <p className="mt-1 font-semibold text-navy">{c.title}</p>
                  <p className="mt-1 break-words text-muted">{c.ref}</p>
                  <div className="mt-2">
                    <CopyButton text={c.ref} />
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </>
  );
}
