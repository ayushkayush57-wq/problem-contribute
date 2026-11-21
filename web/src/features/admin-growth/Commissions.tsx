import { useNavigate } from 'react-router-dom';
import {
  PageHeader,
  DataTable,
  Pagination,
  FilterSelect,
  StatusBadge,
} from '@/components/admin/kit';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { K, useNameLookups } from './api';
import { FilterBar, Money } from './ui';
import { COMMISSION_STATUSES, type Commission } from './types';

export default function Commissions() {
  const nav = useNavigate();
  const names = useNameLookups();
  const f = useUrlFilters({ publisherId: '', campaignId: '', status: '' });
  const q = usePagedQuery<Commission>(K.commissions, '/admin/commissions', {
    ...f.values,
    page: f.page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Commissions"
        description="Unconfirmed commissions (Pending, Under validation) are not part of any publisher balance."
      />
      <FilterBar>
        <FilterSelect
          label="Publisher"
          value={f.values.publisherId}
          onChange={(v) => f.set({ publisherId: v })}
          options={names.publishers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
        <FilterSelect
          label="Campaign"
          value={f.values.campaignId}
          onChange={(v) => f.set({ campaignId: v })}
          options={names.campaigns.map((c) => ({ value: c.id, label: c.name }))}
        />
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={COMMISSION_STATUSES}
        />
      </FilterBar>
      <DataTable<Commission>
        caption="Commissions"
        rows={q.data?.items}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => nav(`/admin/commissions/${r.id}`)}
        columns={[
          { key: 'p', header: 'Publisher', cell: (r) => names.publisher(r.publisherId) },
          { key: 'c', header: 'Campaign', cell: (r) => names.campaign(r.campaignId) },
          {
            key: 's',
            header: 'Status',
            cell: (r) => (
              <div>
                <StatusBadge status={r.status} />
                {r.statusReason && <p className="text-xs text-muted">{r.statusReason}</p>}
              </div>
            ),
          },
          { key: 'a', header: 'Amount', align: 'right', cell: (r) => <Money v={r.amountMinor} /> },
          { key: 'h', header: 'Hold until', cell: (r) => formatDate(r.holdUntil) },
          { key: 'd', header: 'Created', cell: (r) => formatDate(r.createdAt) },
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
