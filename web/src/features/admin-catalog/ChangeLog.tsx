import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DataTable, PageHeader, Pagination, type Column } from '@/components/admin/kit';
import { Badge } from '@/components/ui/primitives';
import { getChanges, pdKey, type ChangeEntry } from './product-data-api';

export default function ChangeLog() {
  const [sp] = useSearchParams();
  const productId = sp.get('product') ?? '';
  const [page, setPage] = useState(1);
  const params = { productId, page, pageSize: 50 };
  const q = useQuery({
    queryKey: pdKey.changes(params),
    queryFn: () => getChanges(params),
    placeholderData: (p) => p,
  });

  const columns: Column<ChangeEntry>[] = [
    { key: 'at', header: 'When', cell: (r) => new Date(r.at).toLocaleString('en-IN') },
    { key: 'by', header: 'Who', cell: (r) => r.by ?? 'system' },
    {
      key: 'p',
      header: 'Product',
      cell: (r) => <span className="font-semibold text-ink">{r.product?.name ?? '(deleted)'}</span>,
    },
    { key: 'f', header: 'Field', cell: (r) => r.change?.label ?? r.change?.key },
    {
      key: 'b',
      header: 'Before',
      cell: (r) => (
        <span className="whitespace-pre-wrap break-words text-muted">
          {r.change?.before || 'not published'}
        </span>
      ),
    },
    {
      key: 'a',
      header: 'After',
      cell: (r) => (
        <span className="whitespace-pre-wrap break-words font-medium text-ink">
          {r.change?.after || 'not published'}
        </span>
      ),
    },
    {
      key: 's',
      header: 'Source',
      cell: (r) =>
        r.change?.source?.url ? (
          <a
            className="font-semibold text-brand hover:underline"
            href={r.change.source.url}
            target="_blank"
            rel="noreferrer"
          >
            link
          </a>
        ) : r.change?.source?.note ? (
          <Badge tone="warning">sample</Badge>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Change log"
        description="Every field edit, with the value before and after and who made it."
        breadcrumbs={[{ label: 'Product data' }, { label: 'Change log' }]}
      />
      <DataTable
        caption="Field changes, newest first"
        columns={columns}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No field edits yet."
      />
      {q.data && (
        <Pagination
          page={page}
          pageSize={q.data.meta.pageSize}
          total={q.data.meta.total}
          onPage={setPage}
        />
      )}
    </div>
  );
}
