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
import { K } from './api';
import { FilterBar, ShortId } from './ui';
import type { ApprovalRequest } from './types';

export const approvalTypeLabel = (t: string) =>
  t === 'commission_rule.create'
    ? 'Commission rule'
    : t === 'commission.adjustment'
      ? 'Balance adjustment'
      : t === 'setting.change'
        ? 'Setting change'
        : t;

export default function Approvals() {
  const nav = useNavigate();
  const f = useUrlFilters({ status: 'PENDING' });
  const q = usePagedQuery<ApprovalRequest>(K.approvals, '/admin/approvals', {
    status: f.values.status === 'ALL' ? '' : f.values.status,
    page: f.page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Approvals"
        description="Maker-checker requests. You cannot decide requests you raised yourself."
      />
      <FilterBar>
        <FilterSelect
          all="All statuses"
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v || 'ALL' })}
          options={['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']}
        />
      </FilterBar>
      <DataTable<ApprovalRequest>
        caption="Approval requests"
        rows={q.data?.items}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => nav(`/admin/approvals/${r.id}`)}
        columns={[
          {
            key: 't',
            header: 'Type',
            cell: (r) => <span className="font-medium">{approvalTypeLabel(r.type)}</span>,
          },
          {
            key: 'e',
            header: 'Subject',
            cell: (r) =>
              r.type === 'commission_rule.create' ? (
                String(r.payload.name ?? r.entityId)
              ) : (
                <ShortId id={r.entityId} />
              ),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'b', header: 'Requested by', cell: (r) => <ShortId id={r.requestedBy} /> },
          { key: 'd', header: 'Requested', cell: (r) => formatDate(r.requestedAt, true) },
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
