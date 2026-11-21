import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Card } from '@/components/ui/primitives';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useUrlFilters, usePagedQuery } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { FilterBar, Notice, useAction } from '@/features/admin-growth/ui';
import { createRule, eligAdminKeys, searchProducts, type RuleVersion } from './api';
import { summarizeRule } from './ruleForm';

function NewRuleDialog({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const hits = useQuery({
    queryKey: [...eligAdminKeys.products, q],
    queryFn: () => searchProducts(q),
    enabled: q.trim().length >= 2,
  });
  const create = useAction(
    (productId: string) => createRule(productId, { rule: { schemaVersion: 1 } }),
    [eligAdminKeys.rules],
    'Draft created',
    (r) => {
      onClose();
      nav(`/admin/eligibility/${r.id}`);
    },
  );
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New rule version">
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Pick the product. A new draft (the next version number) is created; it does nothing until
          it is submitted and approved by someone else.
        </p>
        <SearchBox
          value={q}
          onChange={setQ}
          label="Find a product"
          placeholder="Type at least 2 letters of the product name…"
        />
        {q.trim().length >= 2 &&
          (hits.isLoading ? (
            <p className="text-sm text-muted" role="status">
              Searching…
            </p>
          ) : !hits.data?.items.length ? (
            <p className="text-sm text-muted">No products found.</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {hits.data.items.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="text-xs text-muted">
                      {p.partner.displayName} · {p.category.key}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    loading={create.isPending && create.variables === p.id}
                    onClick={() => create.mutate(p.id)}
                  >
                    Create draft
                  </Button>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </Modal>
  );
}

const STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'];

export default function RulesList() {
  const f = useUrlFilters({ status: '', productId: '' });
  const [open, setOpen] = useState(false);
  const q = usePagedQuery<RuleVersion>(eligAdminKeys.rules, '/admin/eligibility/rules', {
    status: f.values.status,
    productId: f.values.productId,
    page: f.page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Eligibility rules"
        description="Versioned rules that decide which applicants each product accepts. A rule only takes effect after a different person approves it, and an approved version can never be edited."
        actions={
          <Can perm="eligibility:rules_manage">
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" aria-hidden />
              New rule version
            </Button>
          </Can>
        }
      />
      <div className="mb-4">
        <Notice>
          Products without an active rule version are evaluated from their catalogue fields (age,
          income, employment, cities…). Open a version to test it against a sample applicant before
          submitting it.
        </Notice>
      </div>
      <FilterBar>
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={STATUSES.map((s) => ({
            value: s,
            label: s.charAt(0) + s.slice(1).toLowerCase(),
          }))}
        />
        {f.values.productId && (
          <Button variant="ghost" size="sm" onClick={() => f.set({ productId: '' })}>
            Clear product filter
          </Button>
        )}
      </FilterBar>
      <Card className="p-0">
        <DataTable<RuleVersion>
          caption="Eligibility rule versions"
          rows={q.data?.items}
          loading={q.isLoading}
          error={q.error}
          onRetry={() => void q.refetch()}
          rowKey={(r) => r.id}
          empty={
            <p className="p-6 text-center text-sm text-muted">
              No rule versions yet. Products are evaluated from their catalogue fields until one is
              activated.
            </p>
          }
          columns={[
            {
              key: 'p',
              header: 'Product',
              cell: (r) => (
                <div>
                  <Link
                    className="font-medium text-brand hover:underline"
                    to={`/admin/eligibility/${r.id}`}
                  >
                    {r.product.name}
                  </Link>
                  <p className="text-xs text-muted">{r.product.category}</p>
                </div>
              ),
            },
            { key: 'v', header: 'Version', cell: (r) => `v${r.version}` },
            {
              key: 's',
              header: 'Status',
              cell: (r) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={r.status} />
                  {r.pendingApproval && (
                    <Link
                      to={`/admin/approvals/${r.pendingApproval.id}`}
                      className="text-xs font-semibold text-warning underline"
                    >
                      Awaiting approval
                    </Link>
                  )}
                </div>
              ),
            },
            {
              key: 'r',
              header: 'Criteria',
              cell: (r) => <span className="text-sm">{summarizeRule(r.rule)}</span>,
            },
            { key: 'a', header: 'Approved', cell: (r) => formatDate(r.approvedAt) },
            { key: 'u', header: 'Updated', cell: (r) => formatDate(r.updatedAt, true) },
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
      </Card>
      {open && <NewRuleDialog onClose={() => setOpen(false)} />}
    </>
  );
}
