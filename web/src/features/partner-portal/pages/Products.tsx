import { useQuery } from '@tanstack/react-query';
import { Card, EmptyState } from '@/components/ui/primitives';
import { StatusBadge } from '@/components/admin/kit';
import { formatBps, formatDate, formatPaise } from '@/lib/formatting';
import { fetchProducts, qk } from '../api';
import { PHeader, QView } from '../ui';

export default function Products() {
  const q = useQuery({ queryKey: qk.products, queryFn: fetchProducts });
  return (
    <>
      <PHeader
        title="Products & rates"
        description="Read-only view of your products as listed on Fincaploan. To change rates, upload a rate feed; Fincaploan staff review it before anything goes live."
      />
      <QView q={q}>
        {q.data?.length === 0 && (
          <EmptyState title="No products yet" body="Products are created by Fincaploan staff." />
        )}
        <div className="space-y-4">
          {q.data?.map((p) => (
            <Card key={p.id} className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-navy">{p.name}</h2>
                  <p className="text-xs text-muted">
                    {p.publicId} · {p.category}
                  </p>
                </div>
                <StatusBadge status={p.status} />
              </div>
              <p className="mt-2 text-sm">
                Headline rate: {formatBps(p.minRateBps)} to {formatBps(p.maxRateBps)} · Last
                verified {formatDate(p.lastVerifiedAt)}
              </p>
              {p.slabs.length > 0 && (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-sm">
                    <caption className="sr-only">Rate slabs for {p.name}</caption>
                    <thead className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      <tr>
                        <th scope="col" className="py-2">
                          Version
                        </th>
                        <th scope="col">Status</th>
                        <th scope="col">Rate</th>
                        <th scope="col">Fee</th>
                        <th scope="col">Amount</th>
                        <th scope="col">Tenure</th>
                        <th scope="col">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {p.slabs.map((s) => (
                        <tr key={s.id}>
                          <td className="py-2">v{s.version}</td>
                          <td>
                            <StatusBadge status={s.status} />
                          </td>
                          <td>{formatBps(s.rateBps)}</td>
                          <td>{formatBps(s.feeBps)}</td>
                          <td>
                            {s.minAmountMinor || s.maxAmountMinor
                              ? `${s.minAmountMinor ? formatPaise(s.minAmountMinor) : '0'} to ${s.maxAmountMinor ? formatPaise(s.maxAmountMinor) : 'any'}`
                              : 'Any'}
                          </td>
                          <td>
                            {s.minTenureMonths || s.maxTenureMonths
                              ? `${s.minTenureMonths ?? 1} to ${s.maxTenureMonths ?? 'any'} mo`
                              : 'Any'}
                          </td>
                          <td>
                            {s.minScore || s.maxScore
                              ? `${s.minScore ?? 300} to ${s.maxScore ?? 900}`
                              : 'Any'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          ))}
        </div>
      </QView>
    </>
  );
}
