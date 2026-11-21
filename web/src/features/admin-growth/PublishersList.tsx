import { useNavigate } from 'react-router-dom';
import {
  PageHeader,
  DataTable,
  Pagination,
  SearchBox,
  FilterSelect,
  StatusBadge,
} from '@/components/admin/kit';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import { K } from './api';
import { FilterBar } from './ui';
import { PUBLISHER_STATUSES, type Publisher } from './types';

const DEFAULTS = { type: '', status: '', q: '' };
export default function PublishersList() {
  const nav = useNavigate();
  const f = useUrlFilters(DEFAULTS);
  const params = {
    type: f.values.type,
    status: f.values.status,
    q: f.values.q,
    page: f.page,
    pageSize: 25,
  };
  const q = usePagedQuery<Publisher>(K.publishers, '/admin/publishers', params);
  return (
    <>
      <PageHeader
        title="Affiliates & influencers"
        description="Review, verify and activate publishers. Search matches display name only."
      />
      <FilterBar>
        <SearchBox
          value={f.values.q}
          onChange={(v) => f.set({ q: v })}
          placeholder="Display name…"
          label="Search display name"
        />
        <FilterSelect
          label="Type"
          value={f.values.type}
          onChange={(v) => f.set({ type: v })}
          options={['AFFILIATE', 'INFLUENCER']}
        />
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={PUBLISHER_STATUSES}
        />
      </FilterBar>
      <DataTable<Publisher>
        caption="Publishers"
        rows={q.data?.items}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => nav(`/admin/publishers/${r.id}`)}
        columns={[
          {
            key: 'n',
            header: 'Name',
            cell: (r) => <span className="font-medium">{r.displayName}</span>,
          },
          {
            key: 'id',
            header: 'Public ID',
            cell: (r) => <code className="text-xs">{r.publicId}</code>,
          },
          { key: 't', header: 'Type', cell: (r) => titleCase(r.type) },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'c', header: 'Registered', cell: (r) => formatDate(r.createdAt) },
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
