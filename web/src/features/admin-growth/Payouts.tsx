import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/primitives';
import {
  ConfirmDialog,
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { K, payoutAction, runBatch, useNameLookups } from './api';
import { FilterBar, Money, Notice, ShortId, useAction } from './ui';
import {
  PAYOUT_ACTION_PERM,
  isBatchSelectable,
  isUnknownOutcome,
  legalPayoutActions,
  type PayoutAction,
} from './lib/transitions';
import { PAYOUT_STATUSES, type BatchResult, type Payout } from './types';

export default function Payouts() {
  const { can } = useAuth();
  const names = useNameLookups();
  const f = useUrlFilters({ status: '', publisherId: '' });
  const q = usePagedQuery<Payout>(K.payouts, '/admin/payouts', {
    ...f.values,
    page: f.page,
    pageSize: 25,
  });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dlg, setDlg] = useState<{ p: Payout; a: PayoutAction } | null>(null);
  const [invoice, setInvoice] = useState('');
  const [batch, setBatch] = useState<BatchResult | null>(null);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const inv = [K.payouts, K.commissions, K.finance];
  const act = useAction(
    (v: { id: string; a: PayoutAction; body?: Record<string, unknown> }) =>
      payoutAction(v.id, v.a, v.body),
    inv,
    'Payout updated',
    () => setDlg(null),
  );
  const run = useAction(
    () => runBatch([...sel]),
    inv,
    'Batch submitted',
    (r) => {
      setBatch(r as BatchResult);
      setSel(new Set());
      setConfirmBatch(false);
    },
  );
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const txn = (p: Payout) => p.transactions[0];
  return (
    <>
      <PageHeader
        title="Payouts"
        description="PAID and FAILED arrive later from the payment provider's webhook; refresh to see them."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => q.refetch()} loading={q.isFetching}>
              <RefreshCw className="size-4" />
              Refresh
            </Button>
            <Can perm="payouts:execute">
              <Button size="sm" disabled={sel.size === 0} onClick={() => setConfirmBatch(true)}>
                Execute batch ({sel.size})
              </Button>
            </Can>
          </>
        }
      />
      <FilterBar>
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={PAYOUT_STATUSES}
        />
        <FilterSelect
          label="Publisher"
          value={f.values.publisherId}
          onChange={(v) => f.set({ publisherId: v })}
          options={names.publishers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
      </FilterBar>
      <DataTable<Payout>
        caption="Payouts"
        rows={q.data?.items}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'sel',
            header: 'Select',
            cell: (r) =>
              can('payouts:execute') && isBatchSelectable(r.status) ? (
                <input
                  type="checkbox"
                  className="size-4"
                  aria-label={`Select payout ${r.publicId}`}
                  checked={sel.has(r.id)}
                  onChange={() => toggle(r.id)}
                />
              ) : null,
          },
          {
            key: 'id',
            header: 'Payout',
            cell: (r) => <code className="text-xs">{r.publicId}</code>,
          },
          { key: 'p', header: 'Publisher', cell: (r) => names.publisher(r.publisherId) },
          { key: 'a', header: 'Amount', align: 'right', cell: (r) => <Money v={r.amountMinor} /> },
          {
            key: 's',
            header: 'Status',
            cell: (r) => (
              <div>
                <StatusBadge status={r.status} />
                {r.status === 'PROCESSING' && !txn(r)?.providerRef && (
                  <p className="text-xs text-warning">No provider reference yet</p>
                )}
                {r.decisionNote && <p className="text-xs text-muted">{r.decisionNote}</p>}
              </div>
            ),
          },
          { key: 'c', header: 'Commissions', cell: (r) => r._count.commissions },
          { key: 'r', header: 'Provider ref', cell: (r) => txn(r)?.providerRef ?? '—' },
          { key: 'd', header: 'Requested', cell: (r) => formatDate(r.createdAt, true) },
          {
            key: 'x',
            header: '',
            cell: (r) => (
              <div className="flex gap-1">
                {legalPayoutActions(r.status)
                  .filter((a) => can(PAYOUT_ACTION_PERM[a]))
                  .map((a) => (
                    <Button
                      key={a}
                      size="sm"
                      variant={a === 'reject' ? 'danger' : 'outline'}
                      onClick={() => {
                        setInvoice('');
                        setDlg({ p: r, a });
                      }}
                    >
                      {a === 'retry-dispatch' ? 'Retry dispatch' : a[0]?.toUpperCase() + a.slice(1)}
                    </Button>
                  ))}
              </div>
            ),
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

      {dlg?.a === 'approve' && (
        <Modal
          open
          onOpenChange={(o) => !o && setDlg(null)}
          title="Approve payout"
          description="Needs step-up. The approver must differ from the reviewer, and the beneficiary profile must be verified and unchanged since the request."
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              act.mutate({
                id: dlg.p.id,
                a: 'approve',
                body: invoice.trim() ? { invoiceRef: invoice.trim() } : {},
              });
            }}
          >
            <TextField
              label="Invoice reference (optional)"
              maxLength={100}
              value={invoice}
              onChange={(e) => setInvoice(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDlg(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={act.isPending}>
                Approve
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {dlg?.a === 'reject' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDlg(null)}
          title="Reject payout?"
          danger
          confirmLabel="Reject"
          loading={act.isPending}
          reason={{ label: 'Note (5–300 characters)', min: 5, max: 300 }}
          body="Releases the reserved funds back to the publisher's payable balance. Needs step-up."
          onConfirm={(note) => act.mutate({ id: dlg.p.id, a: 'reject', body: { note } })}
        />
      )}
      {dlg?.a === 'review' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDlg(null)}
          title="Start review?"
          confirmLabel="Start review"
          loading={act.isPending}
          body="Moves the payout to UNDER_REVIEW and records you as reviewer; you will not be able to approve it."
          onConfirm={() => act.mutate({ id: dlg.p.id, a: 'review' })}
        />
      )}
      {dlg?.a === 'retry-dispatch' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDlg(null)}
          title="Retry dispatch?"
          confirmLabel="Retry"
          loading={act.isPending}
          body="Re-sends the in-flight transaction with the same idempotency key. Use when the first dispatch outcome is unknown. Needs step-up."
          onConfirm={() => act.mutate({ id: dlg.p.id, a: 'retry-dispatch' })}
        />
      )}
      <ConfirmDialog
        open={confirmBatch}
        onOpenChange={setConfirmBatch}
        title={`Dispatch ${sel.size} payout(s)?`}
        confirmLabel="Execute"
        loading={run.isPending}
        onConfirm={() => run.mutate(undefined)}
        body="Sends money through the payment provider. You must differ from each payout's reviewer and approver. The response is 'success' even if individual items fail; results are listed afterwards. Needs step-up."
      />
      {batch && (
        <Modal
          open
          onOpenChange={(o) => !o && setBatch(null)}
          title="Batch results"
          description={`Batch ${batch.batchId}`}
        >
          <ul className="space-y-2 text-sm">
            {batch.results.map((r) => (
              <li key={r.payoutId} className="rounded-xl border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <ShortId id={r.payoutId} />
                  <span className="font-semibold">{r.ok ? 'Accepted' : 'Failed'}</span>
                </div>
                {r.error && <p className="text-danger">{r.error}</p>}
                {r.providerRef && <p className="text-muted">Provider ref {r.providerRef}</p>}
                {isUnknownOutcome(r) && (
                  <div className="mt-1">
                    <Notice tone="warning">
                      Dispatch outcome unknown: no provider reference came back. The payout stays
                      PROCESSING; use Retry dispatch.
                    </Notice>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">
            Final PAID or FAILED status arrives via provider webhook. Refresh the list later.
          </p>
        </Modal>
      )}
    </>
  );
}
