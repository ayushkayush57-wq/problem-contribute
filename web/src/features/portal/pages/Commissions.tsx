import { useQuery } from '@tanstack/react-query';
import { DataTable, FilterSelect, Pagination, StatusBadge } from '@/components/admin/kit';
import { Card } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { fetchCampaigns, qk } from '../api';
import type { PortalCommission } from '../types';
import { PortalHeader, shortId } from '../ui';

const STATUSES = [
  'PENDING',
  'UNDER_VALIDATION',
  'CONFIRMED',
  'PAYABLE',
  'APPROVED_FOR_PAYOUT',
  'PROCESSING',
  'PAID',
  'REJECTED',
  'REVERSED',
];
const DEFAULTS = { status: '', campaignId: '' };
const ESTIMATE = ['PENDING', 'UNDER_VALIDATION'];

export default function Commissions() {
  const f = useUrlFilters(DEFAULTS);
  const campaigns = useQuery({ queryKey: qk.campaigns, queryFn: fetchCampaigns });
  const q = usePagedQuery<PortalCommission>(qk.commissions, '/portal/commissions', {
    status: f.values.status,
    campaignId: f.values.campaignId,
    page: f.page,
    pageSize: 25,
  });
  const name = (id: string) =>
    campaigns.data?.find((c) => c.id === id)?.name ?? `Campaign ${shortId(id)}`;
  return (
    <>
      <PortalHeader
        title="Commissions"
        description="Pending and under-validation amounts are estimates and may change or be rejected. They are not part of your balance until confirmed."
      />
      <Card className="mb-4 flex flex-wrap gap-3 p-4 sm:p-5">
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={STATUSES}
        />
        <FilterSelect
          label="Campaign"
          value={f.values.campaignId}
          onChange={(v) => f.set({ campaignId: v })}
          options={(campaigns.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
        />
      </Card>
      <DataTable<PortalCommission>
        caption="Commissions"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          { key: 'd', header: 'Created', cell: (r) => formatDate(r.createdAt) },
          { key: 'c', header: 'Campaign', cell: (r) => name(r.campaignId) },
          {
            key: 'a',
            header: 'Amount',
            align: 'right',
            cell: (r) => (
              <span>
                {formatPaise(r.amountMinor, { decimals: true })}
                {ESTIMATE.includes(r.status) && (
                  <span className="ml-1 text-xs text-warning">(estimate)</span>
                )}
              </span>
            ),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'r',
            header: 'Reason',
            cell: (r) => (r.statusReason ? titleCase(r.statusReason) : '—'),
          },
          { key: 'h', header: 'Hold until', cell: (r) => formatDate(r.holdUntil) },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
    </>
  );
}
