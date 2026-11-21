import { useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { DataTable, PageHeader } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge, Input } from '@/components/ui/primitives';
import { useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import { auditPage, verifyAudit } from './api';
import { FilterRow, Pre, ShortId } from './shared';
import type { AuditEntry } from './types';

export default function AuditPage() {
  const { values, set } = useUrlFilters({ action: '', actorId: '', entityType: '', entityId: '' });
  const q = useInfiniteQuery({
    queryKey: ['crm', 'audit', values],
    initialPageParam: '',
    queryFn: ({ pageParam }) => auditPage({ ...values, cursor: pageParam, limit: '50' }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const verify = useMutation({ mutationFn: verifyAudit });
  const [open, setOpen] = useState<string | null>(null);
  const rows: AuditEntry[] = q.data?.pages.flatMap((p) => p.items) ?? [];
  const f = (k: keyof typeof values, label: string, ph?: string) => (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted">
      {label}
      <Input
        defaultValue={values[k]}
        placeholder={ph}
        onBlur={(e) => set({ [k]: e.target.value.trim() })}
        onKeyDown={(e) => {
          if (e.key === 'Enter') set({ [k]: e.currentTarget.value.trim() });
        }}
      />
    </label>
  );
  return (
    <>
      <PageHeader
        title="Audit log"
        description="Newest first, exact-match filters (press Enter). The API has no date or text search."
        actions={
          <Can perm="audit:verify">
            <Button variant="outline" loading={verify.isPending} onClick={() => verify.mutate()}>
              Verify integrity
            </Button>
          </Can>
        }
      />
      {verify.data && (
        <div role="status" className="mb-4 rounded-xl border border-line bg-surface p-3 text-sm">
          <p className="font-semibold">
            {verify.data.ok ? (
              <Badge tone="success">Chain intact</Badge>
            ) : (
              <Badge tone="danger">Chain broken</Badge>
            )}{' '}
            {verify.data.checked.toLocaleString('en-IN')} entries checked
            {verify.data.brokenAtId && <> · broken at entry {verify.data.brokenAtId}</>}
          </p>
          <Pre value={verify.data} />
        </div>
      )}
      <FilterRow>
        {f('action', 'Action', 'lead.status_changed')}
        {f('actorId', 'Actor id', 'UUID')}
        {f('entityType', 'Entity type')}
        {f('entityId', 'Entity id')}
      </FilterRow>
      <DataTable
        caption="Audit log"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.isLoading ? undefined : rows}
        rowKey={(r) => r.id}
        columns={[
          { key: 'at', header: 'When', cell: (r) => formatDate(r.createdAt, true) },
          {
            key: 'ac',
            header: 'Action',
            cell: (r) => <span className="font-mono text-xs">{r.action}</span>,
          },
          {
            key: 'actor',
            header: 'Actor',
            cell: (r) =>
              r.actorType === 'SYSTEM' ? <Badge>System</Badge> : <ShortId id={r.actorId} />,
          },
          {
            key: 'e',
            header: 'Entity',
            cell: (r) =>
              r.entityType ? (
                <span className="text-xs">
                  {r.entityType} <ShortId id={r.entityId} />
                </span>
              ) : (
                '—'
              ),
          },
          { key: 'ip', header: 'IP', cell: (r) => r.ip ?? '—' },
          {
            key: 'm',
            header: '',
            cell: (r) => (
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={open === r.id}
                onClick={() => setOpen(open === r.id ? null : r.id)}
              >
                {open === r.id ? 'Hide' : 'Details'}
              </Button>
            ),
          },
        ]}
      />
      {open && (
        <div className="mt-3">
          <Pre value={rows.find((r) => r.id === open)} />
        </div>
      )}
      <div className="mt-4 flex justify-center">
        {q.hasNextPage ? (
          <Button
            variant="outline"
            loading={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            Load older entries
          </Button>
        ) : (
          rows.length > 0 && <p className="text-xs text-muted">End of log</p>
        )}
      </div>
    </>
  );
}
