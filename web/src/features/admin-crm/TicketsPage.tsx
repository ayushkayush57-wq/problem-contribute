import { Link, useNavigate } from 'react-router-dom';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Badge } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import { keys } from './api';
import { FilterRow, ShortId, isUuid } from './shared';
import { TICKET_STATUSES, type TicketItem } from './types';

export default function TicketsPage() {
  const nav = useNavigate();
  const { values, set, page } = useUrlFilters({
    status: '',
    unassigned: '',
    breached: '',
    assignedTo: '',
  });
  const q = usePagedQuery<TicketItem>(keys.tickets, '/admin/tickets', {
    ...values,
    assignedTo: isUuid(values.assignedTo) ? values.assignedTo : undefined,
    page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Support tickets"
        description="Most urgent first. The API has no ticket search or requester name."
      />
      <FilterRow>
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={TICKET_STATUSES}
        />
        <FilterSelect
          label="Assignment"
          value={values.unassigned}
          onChange={(v) => set({ unassigned: v })}
          options={[{ value: 'true', label: 'Unassigned only' }]}
        />
        <FilterSelect
          label="SLA"
          value={values.breached}
          onChange={(v) => set({ breached: v })}
          options={[{ value: 'true', label: 'Breached only' }]}
        />
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          Assignee id
          <input
            value={values.assignedTo}
            onChange={(e) => set({ assignedTo: e.target.value.trim() })}
            placeholder="staff UUID"
            className="h-11 w-44 rounded-xl border border-line bg-surface px-3 font-mono text-xs"
          />
        </label>
      </FilterRow>
      <DataTable
        caption="Tickets"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(t) => t.id}
        onRowClick={(t) => nav(`/admin/tickets/${t.id}`)}
        columns={[
          {
            key: 's',
            header: 'Ticket',
            cell: (t) => (
              <Link
                className="font-semibold text-brand-deep hover:underline"
                to={`/admin/tickets/${t.id}`}
                onClick={(e) => e.stopPropagation()}
              >
                {t.subject}
                <span className="block font-mono text-xs font-normal text-muted">{t.publicId}</span>
              </Link>
            ),
          },
          { key: 'st', header: 'Status', cell: (t) => <StatusBadge status={t.status} /> },
          { key: 'c', header: 'Category', cell: (t) => titleCase(t.category) },
          { key: 'pr', header: 'Priority', cell: (t) => t.priority },
          { key: 'r', header: 'Requester', cell: (t) => titleCase(t.requesterType) },
          {
            key: 'sla',
            header: 'SLA',
            cell: (t) =>
              t.firstResponseAt ? (
                <Badge tone="success">Responded</Badge>
              ) : t.slaDueAt &&
                new Date(t.slaDueAt) < new Date() &&
                ['OPEN', 'IN_PROGRESS'].includes(t.status) ? (
                <Badge tone="danger">SLA breached</Badge>
              ) : (
                <span className="text-xs text-muted">Due {formatDate(t.slaDueAt, true)}</span>
              ),
          },
          {
            key: 'a',
            header: 'Assignee',
            cell: (t) =>
              t.assignedTo ? (
                <ShortId id={t.assignedTo} />
              ) : (
                <Badge tone="warning">Unassigned</Badge>
              ),
          },
          { key: 'cr', header: 'Created', cell: (t) => formatDate(t.createdAt, true) },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}
    </>
  );
}
