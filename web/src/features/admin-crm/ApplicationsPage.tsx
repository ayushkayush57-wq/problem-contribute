import { Link, useNavigate } from 'react-router-dom';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { keys } from './api';
import { FilterRow, ShortId } from './shared';
import { APPLICATION_STATUSES, type AppListItem } from './types';

export default function ApplicationsPage() {
  const nav = useNavigate();
  const { values, set, page } = useUrlFilters({ status: '', q: '' });
  const q = usePagedQuery<AppListItem>(keys.apps, '/admin/applications', {
    ...values,
    page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Applications"
        description="Search matches the exact reference (e.g. APP-2026-ABCDEF1234). Product and partner names are not included by the API, so ids are shown."
      />
      <FilterRow>
        <div className="min-w-56">
          <SearchBox
            value={values.q}
            onChange={(v) => set({ q: v.toUpperCase() })}
            placeholder="Exact reference"
            label="Search by reference"
          />
        </div>
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={APPLICATION_STATUSES}
        />
      </FilterRow>
      <DataTable
        caption="Applications"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(a) => a.id}
        onRowClick={(a) => nav(`/admin/applications/${a.id}`)}
        columns={[
          {
            key: 'ref',
            header: 'Reference',
            cell: (a) => (
              <Link
                className="font-mono font-semibold text-brand-deep hover:underline"
                to={`/admin/applications/${a.id}`}
                onClick={(e) => e.stopPropagation()}
              >
                {a.reference}
              </Link>
            ),
          },
          { key: 'st', header: 'Status', cell: (a) => <StatusBadge status={a.status} /> },
          {
            key: 'lead',
            header: 'Lead',
            cell: (a) => (
              <Link
                className="text-brand-deep underline"
                to={`/admin/leads/${a.leadId}`}
                onClick={(e) => e.stopPropagation()}
              >
                Open lead
              </Link>
            ),
          },
          { key: 'prod', header: 'Product', cell: (a) => <ShortId id={a.productId} /> },
          { key: 'partner', header: 'Partner', cell: (a) => <ShortId id={a.partnerId} /> },
          { key: 'c', header: 'Created', cell: (a) => formatDate(a.createdAt, true) },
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
