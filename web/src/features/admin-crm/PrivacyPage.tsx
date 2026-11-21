import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ConfirmDialog,
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate, titleCase } from '@/lib/formatting';
import { keys, privacyAction, privacyExport } from './api';
import { FilterRow, Pre, ShortId } from './shared';
import type { Obj, PrivacyRequest } from './types';

export default function PrivacyPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { values, set, page } = useUrlFilters({ status: '' });
  const q = usePagedQuery<PrivacyRequest>(keys.privacy, '/admin/privacy-requests', {
    ...values,
    page,
    pageSize: 25,
  });
  const [act, setAct] = useState<{ r: PrivacyRequest; kind: 'complete' | 'reject' } | null>(null);
  const [exp, setExp] = useState<{ id: string; data: Obj } | null>(null);
  const done = () => void qc.invalidateQueries({ queryKey: keys.privacy });
  const start = useMutation({
    mutationFn: (id: string) => privacyAction(id, 'start'),
    onSuccess: () => {
      toast.success('Request started');
      done();
    },
  });
  const resolve = useMutation({
    mutationFn: (v: { id: string; kind: string; resolution: string }) =>
      privacyAction(v.id, v.kind, { resolution: v.resolution }),
    onSuccess: () => {
      toast.success('Request closed');
      setAct(null);
      done();
    },
  });
  const exportM = useMutation({
    mutationFn: privacyExport,
    onSuccess: (data, id) => setExp({ id, data }),
  });
  const handle = can('privacy:handle');
  return (
    <>
      <PageHeader
        title="Privacy requests"
        description="Earliest due first. Completing a deletion request anonymises the customer and cannot be undone; it is blocked while applications are in progress."
      />
      <FilterRow>
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={['OPEN', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']}
        />
      </FilterRow>
      <DataTable
        caption="Privacy requests"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 't',
            header: 'Type',
            cell: (r) => (
              <span>
                {titleCase(r.type)}
                <span className="block font-mono text-xs text-muted">{r.customer.publicId}</span>
              </span>
            ),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'd',
            header: 'Due',
            cell: (r) => (
              <span>
                {formatDate(r.dueAt)}{' '}
                {new Date(r.dueAt) < new Date() && ['OPEN', 'IN_PROGRESS'].includes(r.status) && (
                  <Badge tone="danger">Overdue</Badge>
                )}
              </span>
            ),
          },
          {
            key: 'det',
            header: 'Details',
            cell: (r) => (
              <span className="line-clamp-2 max-w-xs">{r.details ?? r.resolution ?? '—'}</span>
            ),
          },
          { key: 'h', header: 'Handled by', cell: (r) => <ShortId id={r.handledBy} /> },
          {
            key: 'a',
            header: 'Actions',
            cell: (r) =>
              handle && ['OPEN', 'IN_PROGRESS'].includes(r.status) ? (
                <div className="flex flex-wrap gap-1.5">
                  {r.status === 'OPEN' && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={start.isPending && start.variables === r.id}
                      onClick={() => start.mutate(r.id)}
                    >
                      Start
                    </Button>
                  )}
                  {r.type === 'ACCESS' && can('sensitive:view') && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={exportM.isPending && exportM.variables === r.id}
                      onClick={() => exportM.mutate(r.id)}
                    >
                      Export data
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setAct({ r, kind: 'complete' })}>
                    Complete
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setAct({ r, kind: 'reject' })}>
                    Reject
                  </Button>
                </div>
              ) : null,
          },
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
      <ConfirmDialog
        open={!!act}
        onOpenChange={(o) => !o && setAct(null)}
        danger
        loading={resolve.isPending}
        title={
          act?.kind === 'complete'
            ? `Complete ${titleCase(act.r.type)} request?`
            : 'Reject request?'
        }
        confirmLabel={act?.kind === 'complete' ? 'Complete' : 'Reject'}
        body={
          act?.kind === 'complete' ? (
            <p>
              {act.r.type === 'DELETION'
                ? 'This anonymises the customer and their leads, disables their login and revokes sessions. It cannot be undone. '
                : ''}
              You may be asked for your authenticator code.
            </p>
          ) : (
            <p>The customer will see this resolution.</p>
          )
        }
        reason={{ label: 'Resolution (5 to 1000 characters)', min: 5, max: 1000 }}
        onConfirm={(resolution) =>
          act && resolve.mutate({ id: act.r.id, kind: act.kind, resolution: resolution ?? '' })
        }
      />
      <Modal
        open={!!exp}
        onOpenChange={(o) => !o && setExp(null)}
        side
        title="Customer data export"
        description="Contains decrypted personal data. This view is audited; close it when done."
      >
        {exp && <Pre value={exp.data} />}
      </Modal>
    </>
  );
}
