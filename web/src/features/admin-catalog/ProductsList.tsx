import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Can } from '@/lib/auth/guards';
import { Button } from '@/components/ui/button';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Badge } from '@/components/ui/primitives';
import { useUrlFilters, usePagedQuery } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { listCategories, listPartners, qk } from './api';
import type { ProductRow } from './types';

const DEFAULTS = { status: '', categoryId: '', partnerId: '', q: '' };

export default function ProductsList() {
  const f = useUrlFilters(DEFAULTS);
  const nav = useNavigate();
  const q = usePagedQuery<ProductRow>(qk.products, '/admin/products', {
    ...f.values,
    page: f.page,
    pageSize: 25,
  });
  const cats = useQuery({ queryKey: qk.categories, queryFn: listCategories });
  const partners = useQuery({
    queryKey: [...qk.partners, 'options'],
    queryFn: () => listPartners({ pageSize: 100 }),
    retry: false,
  });
  return (
    <>
      <PageHeader
        title="Products"
        description="Loan, insurance and other catalog products. Filtering and paging happen on the server."
        actions={
          <Can perm="products:create">
            <Button asChild>
              <Link to="/admin/products/new">
                <Plus className="size-4" />
                New product
              </Link>
            </Button>
          </Can>
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchBox
          value={f.values.q}
          onChange={(v) => f.set({ q: v })}
          placeholder="Search by name"
          label="Search products by name"
        />
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED']}
        />
        <FilterSelect
          label="Category"
          value={f.values.categoryId}
          onChange={(v) => f.set({ categoryId: v })}
          options={(cats.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
        />
        <FilterSelect
          label="Partner"
          value={f.values.partnerId}
          onChange={(v) => f.set({ partnerId: v })}
          options={(partners.data?.items ?? []).map((p) => ({ value: p.id, label: p.displayName }))}
        />
      </div>
      <DataTable<ProductRow>
        caption="Products"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => nav(`/admin/products/${r.id}`)}
        columns={[
          {
            key: 'name',
            header: 'Product',
            cell: (r) => (
              <>
                <Link
                  className="font-semibold text-ink hover:underline"
                  to={`/admin/products/${r.id}`}
                >
                  {r.name}
                </Link>
                {r.isSample && (
                  <span
                    className="ml-2 rounded-full bg-surface-gold px-2 py-0.5 text-xs font-semibold text-gold-deep"
                    title="Invented demo data. Never shown on the public site, sitemap or chatbot."
                  >
                    Sample
                  </span>
                )}
              </>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            cell: (r) => (
              <span className="flex flex-wrap gap-1">
                <StatusBadge status={r.status} />
                {!r.enabled && <Badge tone="warning">Disabled</Badge>}
              </span>
            ),
          },
          {
            key: 'cat',
            header: 'Category',
            cell: (r) => (
              <span>
                {r.category.key}
                <span className="ml-1 text-xs text-muted">({r.category.vertical})</span>
              </span>
            ),
          },
          { key: 'partner', header: 'Partner', cell: (r) => r.partner.displayName },
          { key: 'ver', header: 'Verified', cell: (r) => formatDate(r.lastVerifiedAt) },
          { key: 'upd', header: 'Updated', cell: (r) => formatDate(r.updatedAt, true) },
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
