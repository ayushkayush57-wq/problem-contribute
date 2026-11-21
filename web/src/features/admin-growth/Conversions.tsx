import { useState } from 'react';
import {
  PageHeader,
  DataTable,
  Pagination,
  FilterSelect,
  StatusBadge,
  ConfirmDialog,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Can } from '@/lib/auth/guards';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import { K, reverseConversion, useNameLookups } from './api';
import { FilterBar, Money, Notice, useAction } from './ui';
import { CONVERSION_TYPES, type Conversion } from './types';

export default function Conversions() {
  const f = useUrlFilters({ publisherId: '', campaignId: '', status: '', type: '' });
  const names = useNameLookups();
  const [target, setTarget] = useState<Conversion | null>(null);
  const q = usePagedQuery<Conversion>(K.conversions, '/admin/conversions', {
    ...f.values,
    page: f.page,
    pageSize: 25,
  });
  const m = useAction(
    (v: { id: string; reason: string }) => reverseConversion(v.id, v.reason),
    [K.conversions, K.commissions, K.finance],
    'Conversion reversed. The commission is reversed asynchronously.',
    () => setTarget(null),
  );
  return (
    <>
      <PageHeader
        title="Conversions"
        description="No date, lead or source filters are available from the API."
      />
      <FilterBar>
        <FilterSelect
          label="Publisher"
          value={f.values.publisherId}
          onChange={(v) => f.set({ publisherId: v })}
          options={names.publishers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
        <FilterSelect
          label="Campaign"
          value={f.values.campaignId}
          onChange={(v) => f.set({ campaignId: v })}
          options={names.campaigns.map((c) => ({ value: c.id, label: c.name }))}
        />
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={['VALID', 'REJECTED', 'REVERSED']}
        />
        <FilterSelect
          label="Type"
          value={f.values.type}
          onChange={(v) => f.set({ type: v })}
          options={CONVERSION_TYPES}
        />
      </FilterBar>
      {(names.publishers.length >= 100 || names.campaigns.length >= 100) && (
        <div className="mb-3">
          <Notice>
            Filter lists show the first 100 publishers/campaigns. Names beyond that appear as short
            ids.
          </Notice>
        </div>
      )}
      <DataTable<Conversion>
        caption="Conversions"
        rows={q.data?.items}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'l',
            header: 'Lead',
            cell: (r) => <code className="text-xs">{r.lead.publicId}</code>,
          },
          { key: 'p', header: 'Publisher', cell: (r) => names.publisher(r.publisherId) },
          { key: 'c', header: 'Campaign', cell: (r) => names.campaign(r.campaignId) },
          {
            key: 't',
            header: 'Type',
            cell: (r) => (
              <>
                {titleCase(r.type)}
                {r.isQualifying && <span className="ml-1 text-xs text-muted">(qualifying)</span>}
              </>
            ),
          },
          {
            key: 's',
            header: 'Status',
            cell: (r) => (
              <div>
                <StatusBadge status={r.status} />
                {r.reason && <p className="text-xs text-muted">{titleCase(r.reason)}</p>}
              </div>
            ),
          },
          { key: 'a', header: 'Amount', align: 'right', cell: (r) => <Money v={r.amountMinor} /> },
          { key: 'o', header: 'Occurred', cell: (r) => formatDate(r.occurredAt, true) },
          {
            key: 'x',
            header: '',
            cell: (r) =>
              r.status === 'VALID' ? (
                <Can perm="conversions:reverse">
                  <Button size="sm" variant="outline" onClick={() => setTarget(r)}>
                    Reverse
                  </Button>
                </Can>
              ) : null,
          },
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
      {target && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setTarget(null)}
          title="Reverse this conversion?"
          danger
          confirmLabel="Reverse"
          loading={m.isPending}
          body={
            <p>
              Lead {target.lead.publicId}: the linked commission becomes REVERSED and a negative
              ledger entry is posted. If the commission was already approved for payout this is a
              clawback and the publisher’s payable balance can go negative. Requires step-up.
            </p>
          }
          reason={{ label: 'Reason (5–300 characters)', min: 5, max: 300 }}
          onConfirm={(reason) => m.mutate({ id: target.id, reason: reason ?? '' })}
        />
      )}
    </>
  );
}
