import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  type Column,
} from '@/components/admin/kit';
import { Badge, Card } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { getAudit, pdKey, type AuditFinding } from './product-data-api';

export default function DataAudit() {
  const [rule, setRule] = useState('');
  const [family, setFamily] = useState('');
  const [page, setPage] = useState(1);
  const params = { rule, family, page, pageSize: 50 };
  const q = useQuery({
    queryKey: pdKey.audit(params),
    queryFn: () => getAudit(params),
    placeholderData: (p) => p,
  });

  const columns: Column<AuditFinding>[] = [
    {
      key: 'sev',
      header: 'Severity',
      cell: (r) => <Badge tone={r.severity === 'error' ? 'danger' : 'warning'}>{r.severity}</Badge>,
    },
    {
      key: 'rule',
      header: 'Rule',
      cell: (r) => q.data?.meta.summary.find((s) => s.rule === r.rule)?.label ?? r.rule,
    },
    {
      key: 'product',
      header: 'Product',
      cell: (r) => <span className="font-semibold text-ink">{r.productName}</span>,
    },
    { key: 'detail', header: 'Finding', cell: (r) => <span className="text-sm">{r.detail}</span> },
    {
      key: 'fix',
      header: 'Fix',
      cell: (r) =>
        r.productId ? (
          <Link
            className="font-semibold text-brand hover:underline"
            to={`/admin/product-data?product=${r.productId}${r.fieldKey ? `&field=${encodeURIComponent(r.fieldKey)}` : ''}`}
          >
            Open
          </Link>
        ) : (
          <Link className="font-semibold text-brand hover:underline" to="/admin/products/new">
            Add a product
          </Link>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Data audit"
        description="Every product that breaks a data rule. A finding is a thing to fix or to explain, never to hide."
        breadcrumbs={[{ label: 'Product data' }, { label: 'Data audit' }]}
      />
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {q.data?.meta.summary.map((s) => (
          <button
            key={s.rule}
            type="button"
            aria-pressed={rule === s.rule}
            onClick={() => {
              setRule(rule === s.rule ? '' : s.rule);
              setPage(1);
            }}
            className="text-left focus-visible:outline-2"
          >
            <Card
              className={cn(
                'h-full p-4 transition-colors hover:border-brand/40',
                rule === s.rule && 'border-brand bg-surface-blue',
              )}
            >
              <p className="font-display text-3xl font-extrabold text-ink">{s.count}</p>
              <p className="mt-1 text-sm font-medium text-ink">{s.label}</p>
              <Badge tone={s.severity === 'error' ? 'danger' : 'warning'} className="mt-2">
                {s.severity}
              </Badge>
            </Card>
          </button>
        ))}
      </div>
      <div className="mb-4 max-w-xs">
        <FilterSelect
          label="Family"
          value={family}
          onChange={(v) => {
            setFamily(v);
            setPage(1);
          }}
          all="All"
          options={[
            { value: 'loan', label: 'Loans' },
            { value: 'insurance', label: 'Insurance' },
          ]}
        />
      </div>
      <DataTable
        caption="Data audit findings"
        columns={columns}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => `${r.rule}-${r.productId}-${r.detail}`}
        empty="No findings. Either the data is clean or there is no data."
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
