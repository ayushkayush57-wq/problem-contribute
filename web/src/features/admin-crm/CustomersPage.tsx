import { DataTable, PageHeader, Pagination } from '@/components/admin/kit';
import { Badge } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import type { Customer } from './types';

export default function CustomersPage() {
  const { set, page } = useUrlFilters({});
  const q = usePagedQuery<Customer>(['crm', 'customers'], '/admin/customers', {
    page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Customers"
        description="Phone numbers are masked. The API offers no customer search or detail view yet."
      />
      <DataTable
        caption="Customers"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(c) => c.id}
        columns={[
          { key: 'n', header: 'Name', cell: (c) => c.fullName ?? '—' },
          {
            key: 'id',
            header: 'Customer id',
            cell: (c) => <span className="font-mono text-xs">{c.id}</span>,
          },
          {
            key: 'p',
            header: 'Phone',
            cell: (c) => <span className="font-mono text-xs">{c.phone}</span>,
          },
          { key: 'c', header: 'City', cell: (c) => c.city ?? '—' },
          {
            key: 'a',
            header: 'Anonymised',
            cell: (c) =>
              c.anonymized ? (
                <Badge tone="warning">Anonymised</Badge>
              ) : (
                <span className="text-muted">No</span>
              ),
          },
          { key: 'd', header: 'Joined', cell: (c) => formatDate(c.createdAt) },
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
