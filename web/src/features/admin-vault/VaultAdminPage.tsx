import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Badge } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { fmtSize } from '@/features/vault/parts';
import { aq, kindLabel, VAULT_KINDS, type AdminVaultDoc } from '@/features/vault/api';

const STATUSES = ['ACTIVE', 'PENDING_SCAN', 'EXPIRED', 'INFECTED', 'DELETED'];
const DEFAULTS = { status: '', kind: '', customer: '' };

export default function VaultAdminPage() {
  const { values, set, page } = useUrlFilters(DEFAULTS);
  const q = usePagedQuery<AdminVaultDoc>(aq.vault, '/admin/vault/documents', {
    page,
    pageSize: 25,
    status: values.status,
    kind: values.kind,
    customer: values.customer,
  });
  return (
    <>
      <PageHeader
        title="Document vault"
        description="Metadata only. File contents are never shown here; a document appears to application reviewers only after the customer shares it with that application. Each view of this list is audited."
      />
      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-card sm:p-4">
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={STATUSES}
        />
        <FilterSelect
          label="Type"
          value={values.kind}
          onChange={(v) => set({ kind: v })}
          options={VAULT_KINDS.map((k) => ({ value: k.value, label: k.label }))}
        />
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          Customer id
          <input
            value={values.customer}
            onChange={(e) => set({ customer: e.target.value.trim() })}
            placeholder="cus_..."
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink"
          />
        </label>
      </div>
      <DataTable
        caption="Vault documents"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(d) => d.id}
        columns={[
          {
            key: 'id',
            header: 'Document',
            cell: (d) => <span className="font-mono text-xs">{d.id}</span>,
          },
          {
            key: 'cu',
            header: 'Customer',
            cell: (d) => <span className="font-mono text-xs">{d.customerId}</span>,
          },
          { key: 'k', header: 'Type', cell: (d) => kindLabel(d.kind) },
          {
            key: 's',
            header: 'Status',
            cell: (d) => (
              <span className="flex flex-wrap gap-1">
                <StatusBadge status={d.status} />
                {d.erased && <Badge tone="neutral">Erased</Badge>}
              </span>
            ),
          },
          {
            key: 'z',
            header: 'Size',
            cell: (d) => `${fmtSize(d.sizeBytes)} ${d.mime.split('/')[1]?.toUpperCase() ?? ''}`,
          },
          { key: 'sh', header: 'Live shares', cell: (d) => d.liveShares },
          {
            key: 'e',
            header: 'Expires',
            cell: (d) => (d.expiresAt ? formatDate(d.expiresAt) : '—'),
          },
          { key: 'c', header: 'Added', cell: (d) => formatDate(d.createdAt) },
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
