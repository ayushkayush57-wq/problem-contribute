import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, EmptyState } from '@/components/ui/primitives';
import { StatusBadge, DataTable } from '@/components/admin/kit';
import { formatDate, titleCase } from '@/lib/formatting';
import { fetchCampaigns, fetchLeads, qk } from '../api';
import { defaultRange, rangeError, rangeToQuery } from '../logic';
import type { LeadRow } from '../types';
import { PortalHeader } from '../ui';

export default function Leads() {
  const [range, setRange] = useState(() => defaultRange());
  const [campaignId, setCampaignId] = useState('');
  const err = rangeError(range.from, range.to);
  const params = { ...rangeToQuery(range.from, range.to), campaignId: campaignId || undefined };
  const q = useQuery({
    queryKey: qk.leads(params),
    queryFn: () => fetchLeads(params),
    enabled: !err,
  });
  const campaigns = useQuery({ queryKey: qk.campaigns, queryFn: fetchCampaigns });
  return (
    <>
      <PortalHeader
        title="Leads report"
        description="Leads attributed to your links. No personal data about the people is shown."
      />
      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4 sm:p-5">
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
      </Card>
      {!err && (
        <>
          <DataTable<LeadRow>
            caption="Attributed leads"
            rows={q.data}
            loading={q.isPending}
            error={q.error}
            onRetry={() => void q.refetch()}
            rowKey={(r) => r.leadRef}
            empty={
              <EmptyState
                title="No attributed leads"
                body="No leads were attributed in this range."
              />
            }
            columns={[
              {
                key: 'ref',
                header: 'Lead ref',
                cell: (r) => <code className="text-xs">{r.leadRef}</code>,
              },
              { key: 'at', header: 'Attributed', cell: (r) => formatDate(r.attributedAt, true) },
              { key: 'm', header: 'Method', cell: (r) => titleCase(r.method) },
              {
                key: 's',
                header: 'Stage',
                cell: (r) => (
                  <span className="inline-flex items-center gap-1.5">
                    <StatusBadge status={r.stage} />
                    {r.flagged && (
                      <span className="text-xs font-semibold text-warning">Flagged</span>
                    )}
                  </span>
                ),
              },
              {
                key: 'c',
                header: 'Conversions',
                cell: (r) =>
                  r.conversions.length === 0 ? (
                    '—'
                  ) : (
                    <ul className="space-y-0.5 text-xs">
                      {r.conversions.map((c, i) => (
                        <li key={i}>
                          {titleCase(c.type)}: <strong>{titleCase(c.status)}</strong>
                          {c.reason ? ` (${titleCase(c.reason)})` : ''}
                        </li>
                      ))}
                    </ul>
                  ),
              },
            ]}
          />
          {q.data && q.data.length >= 500 && (
            <p className="mt-3 text-xs text-muted">
              Showing the newest 500 leads. Narrow the date range to see older ones.
            </p>
          )}
        </>
      )}
    </>
  );
}
