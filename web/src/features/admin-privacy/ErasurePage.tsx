import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ConfirmDialog,
  DataTable,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Card } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate, titleCase } from '@/lib/formatting';
import {
  createRun,
  executeRun,
  keys,
  listNewRequests,
  listOpenRequests,
  requestApproval,
  type ErasureRun,
} from './api';

const STEP_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  ERASED: 'success',
  WOULD_ERASE: 'info',
  RETAINED: 'warning',
  NOTHING: 'neutral',
  FAILED: 'danger',
  BLOCKED: 'danger',
  APPROVED: 'success',
  ISSUED: 'success',
  PLANNED: 'neutral',
};

function StepsTable({ run }: { run: ErasureRun }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-sm">
        <caption className="sr-only">Erasure steps for this run</caption>
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr>
            <th scope="col" className="py-2 pr-3">
              Data store
            </th>
            <th scope="col" className="py-2 pr-3">
              Result
            </th>
            <th scope="col" className="py-2">
              Counts and legal basis
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {run.steps
            .filter((s) => s.step !== 'plan')
            .map((s) => (
              <tr key={s.step}>
                <td className="py-2 pr-3 align-top font-medium">{s.title ?? titleCase(s.step)}</td>
                <td className="py-2 pr-3 align-top">
                  <Badge tone={STEP_TONE[s.status] ?? 'neutral'}>{titleCase(s.status)}</Badge>
                </td>
                <td className="py-2 align-top">
                  {s.counts && Object.keys(s.counts).length > 0 && (
                    <p className="font-mono text-xs">
                      {Object.entries(s.counts)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')}
                    </p>
                  )}
                  {s.reason && <p className="mt-1 text-xs text-muted">{s.reason}</p>}
                  {s.error && <p className="mt-1 text-xs text-danger">{s.error}</p>}
                  {s.certificateId && (
                    <p className="mt-1 font-mono text-xs">Certificate {s.certificateId}</p>
                  )}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ErasurePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { values, set, page } = useUrlFilters({ status: '' });
  const runs = usePagedQuery<ErasureRun>(keys.runs, '/admin/erasure-runs', {
    ...values,
    page,
    pageSize: 25,
  });
  const requests = useQuery({
    queryKey: keys.requests,
    queryFn: async () =>
      [...(await listNewRequests()).items, ...(await listOpenRequests()).items].filter(
        (r) => r.type === 'DELETION',
      ),
  });
  const [pick, setPick] = useState('');
  const [view, setView] = useState<ErasureRun | null>(null);
  const [exec, setExec] = useState<ErasureRun | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.runs });
    void qc.invalidateQueries({ queryKey: keys.requests });
  };
  const create = useMutation({
    mutationFn: (v: { id: string; dry: boolean }) => createRun(v.id, v.dry),
    onSuccess: (r) => {
      toast.success(
        r.dryRun
          ? 'Dry run finished: nothing was changed'
          : 'Erasure planned: request approval next',
      );
      refresh();
      if (r.dryRun) setView(r);
    },
  });
  const approve = useMutation({
    mutationFn: requestApproval,
    onSuccess: () => {
      toast.success('Approval requested: a second administrator must approve it');
      refresh();
    },
  });
  const run = useMutation({
    mutationFn: executeRun,
    onSuccess: (r) => {
      toast.success(
        r.status === 'COMPLETED' ? 'Erasure completed' : `Run finished as ${titleCase(r.status)}`,
      );
      setExec(null);
      refresh();
      setView(r);
    },
  });
  const allowed = can('erasure:run');

  return (
    <>
      <PageHeader
        title="Data erasure (DPDP)"
        description="Orchestrated erasure for deletion requests. Always dry-run first. A real run needs approval from a second administrator and a fresh authenticator check, and is irreversible. Financial, audit and consent records are retained with the legal reason recorded."
      />
      {allowed && (
        <Card className="mb-6 p-5">
          <h2 className="font-bold text-ink">Plan an erasure</h2>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium text-ink">
              Deletion request
              <select
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                className="mt-1.5 block w-full min-w-[16rem] rounded-xl border border-line bg-surface px-3 py-2.5 text-sm"
              >
                <option value="">
                  {requests.isLoading
                    ? 'Loading…'
                    : requests.data?.length
                      ? 'Select a request'
                      : 'No open deletion requests'}
                </option>
                {requests.data?.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.customer.publicId} · due {formatDate(r.dueAt)} · {titleCase(r.status)}
                  </option>
                ))}
              </select>
            </label>
            <Button
              variant="outline"
              disabled={!pick}
              loading={create.isPending && create.variables?.dry === true}
              onClick={() => create.mutate({ id: pick, dry: true })}
            >
              Dry run
            </Button>
            <Button
              disabled={!pick}
              loading={create.isPending && create.variables?.dry === false}
              onClick={() => create.mutate({ id: pick, dry: false })}
            >
              Plan real run
            </Button>
          </div>
          {requests.error ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              Could not load deletion requests.
            </p>
          ) : null}
        </Card>
      )}
      <div className="mb-3 flex items-end gap-3">
        <label className="text-sm font-medium text-ink">
          Status
          <select
            value={values.status}
            onChange={(e) => set({ status: e.target.value })}
            className="mt-1.5 block rounded-xl border border-line bg-surface px-3 py-2 text-sm"
          >
            <option value="">All</option>
            {['PLANNED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'BLOCKED_LEGAL_HOLD'].map(
              (s) => (
                <option key={s} value={s}>
                  {titleCase(s)}
                </option>
              ),
            )}
          </select>
        </label>
        <Link to="/admin/approvals" className="pb-2 text-sm font-medium text-brand-deep underline">
          Open approvals
        </Link>
      </div>
      <DataTable
        caption="Erasure runs"
        loading={runs.isLoading}
        error={runs.error}
        onRetry={() => void runs.refetch()}
        rows={runs.data?.items}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'c',
            header: 'Customer',
            cell: (r) => <span className="font-mono text-xs">{r.customerPublicId}</span>,
          },
          {
            key: 'm',
            header: 'Mode',
            cell: (r) => (
              <Badge tone={r.dryRun ? 'info' : 'warning'}>{r.dryRun ? 'Dry run' : 'Live'}</Badge>
            ),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'a',
            header: 'Approval',
            cell: (r) =>
              r.dryRun ? (
                <span className="text-muted">Not needed</span>
              ) : r.approval ? (
                <StatusBadge status={r.approval.status} />
              ) : (
                <span className="text-muted">Not requested</span>
              ),
          },
          {
            key: 'cert',
            header: 'Certificate',
            cell: (r) =>
              r.certificate ? (
                <span className="font-mono text-xs">{r.certificate.id}</span>
              ) : (
                <span className="text-muted">—</span>
              ),
          },
          { key: 'd', header: 'Created', cell: (r) => formatDate(r.createdAt) },
          {
            key: 'x',
            header: 'Actions',
            cell: (r) => (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setView(r)}>
                  View steps
                </Button>
                {allowed &&
                  !r.dryRun &&
                  ['PLANNED', 'PARTIAL', 'FAILED', 'BLOCKED_LEGAL_HOLD'].includes(r.status) &&
                  !r.approval && (
                    <Button
                      size="sm"
                      loading={approve.isPending && approve.variables === r.id}
                      onClick={() => approve.mutate(r.id)}
                    >
                      Request approval
                    </Button>
                  )}
                {allowed &&
                  !r.dryRun &&
                  ['PLANNED', 'PARTIAL', 'FAILED', 'BLOCKED_LEGAL_HOLD'].includes(r.status) &&
                  r.approval?.status === 'APPROVED' && (
                    <Button size="sm" variant="danger" onClick={() => setExec(r)}>
                      Execute
                    </Button>
                  )}
              </div>
            ),
          },
        ]}
      />
      {runs.data && (
        <Pagination
          page={runs.data.page}
          pageSize={runs.data.pageSize}
          total={runs.data.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}
      <Modal
        open={!!view}
        onOpenChange={(o) => !o && setView(null)}
        side
        title={view?.dryRun ? 'Dry run: what would be erased' : 'Erasure run'}
        description={
          view
            ? `${view.customerPublicId} · ${titleCase(view.status)}${view.dryRun ? ' · nothing was changed' : ''}`
            : undefined
        }
      >
        {view && (
          <div className="space-y-4">
            {view.certificate && (
              <p className="rounded-xl bg-surface-green p-3 text-sm">
                Completion certificate{' '}
                <span className="font-mono font-semibold">{view.certificate.id}</span>, issued{' '}
                {formatDate(view.certificate.issuedAt)}. Digest{' '}
                <span className="break-all font-mono text-xs">{view.certificate.digest}</span>
              </p>
            )}
            {view.error && (
              <p role="alert" className="text-sm text-danger">
                {view.error}
              </p>
            )}
            <StepsTable run={view} />
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={!!exec}
        onOpenChange={(o) => !o && setExec(null)}
        danger
        loading={run.isPending}
        title="Execute erasure?"
        confirmLabel="Erase now"
        body={
          <p>
            This permanently erases the customer&apos;s personal data across every store listed in
            the dry run, deletes vault files from storage, anonymises their profile and disables
            their login. Legally required records are kept. It cannot be undone. You will be asked
            for your authenticator code.
          </p>
        }
        onConfirm={() => exec && run.mutate(exec.id)}
      />
    </>
  );
}
