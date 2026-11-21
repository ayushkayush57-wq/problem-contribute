import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { TextAreaField } from '@/components/ui/primitives';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import { ConfirmDialog, DetailGrid, Field, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { bpsToPercent } from './lib/converters';
import { formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { K, approvalAction, getApproval, useNameLookups } from './api';
import { Notice, ShortId, useAction } from './ui';
import { approvalTypeLabel } from './Approvals';
import type { ApprovalRequest } from './types';

const MONEY_KEYS = new Set(['fixedMinor', 'maxPerConversionMinor', 'amountMinor']);

export function PayloadView({ a }: { a: ApprovalRequest }) {
  const names = useNameLookups();
  const rows: [string, React.ReactNode][] = [];
  for (const [k, v] of Object.entries(a.payload)) {
    if (v === null || v === undefined) continue;
    if (MONEY_KEYS.has(k))
      rows.push([
        titleCase(k.replace('Minor', '').replace(/([A-Z])/g, '_$1')),
        formatPaise(String(v), { decimals: true }),
      ]);
    else if (k === 'percentBps') rows.push(['Percent', `${bpsToPercent(Number(v))}%`]);
    else if (k === 'publisherId') rows.push(['Publisher', names.publisher(String(v))]);
    else if (k === 'campaignId') rows.push(['Campaign', names.campaign(String(v))]);
    else if (k === 'tiers' && Array.isArray(v))
      rows.push([
        'Tiers',
        <ul key={k} className="list-disc pl-4">
          {(v as { minCount: number; fixedMinor?: number; percentBps?: number }[]).map((t, i) => (
            <li key={i}>
              From {t.minCount}:{' '}
              {t.fixedMinor !== undefined ? formatPaise(t.fixedMinor, { decimals: true }) : ''}
              {t.fixedMinor !== undefined && t.percentBps !== undefined ? ' + ' : ''}
              {t.percentBps !== undefined ? `${bpsToPercent(t.percentBps)}%` : ''}
            </li>
          ))}
        </ul>,
      ]);
    else if (k === 'approvalKey') continue;
    else
      rows.push([
        titleCase(k.replace(/([A-Z])/g, '_$1')),
        typeof v === 'object' ? JSON.stringify(v) : String(v),
      ]);
  }
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs uppercase text-muted">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function ApprovalDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { staff } = useAuth();
  const q = useQuery({ queryKey: [...K.approvals, id], queryFn: () => getApproval(id) });
  const [dlg, setDlg] = useState<'approve' | 'reject' | 'cancel' | null>(null);
  const [note, setNote] = useState('');
  const inv = [K.approvals, K.rules, K.commissions, K.finance, K.publishers];
  const m = useAction(
    (v: { a: 'approve' | 'reject' | 'cancel'; body?: Record<string, unknown> }) =>
      approvalAction(id, v.a, v.body),
    inv,
    (r) => (r ? 'Decision recorded' : 'Done'),
    () => {
      setDlg(null);
      setNote('');
    },
  );
  if (q.isLoading) return <PageSpinner />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const a = q.data;
  const pending = a.status === 'PENDING';
  const own = staff?.id === a.requestedBy;
  void nav;
  return (
    <>
      <PageHeader
        title={approvalTypeLabel(a.type)}
        breadcrumbs={[{ label: 'Approvals', to: '/admin/approvals' }, { label: id.slice(0, 8) }]}
        actions={
          pending &&
          (own ? (
            <Can perm="approvals:view">
              <Button variant="outline" size="sm" onClick={() => setDlg('cancel')}>
                Cancel my request
              </Button>
            </Can>
          ) : (
            <Can perm="approvals:decide">
              <Button size="sm" onClick={() => setDlg('approve')}>
                Approve
              </Button>
              <Button size="sm" variant="danger" onClick={() => setDlg('reject')}>
                Reject
              </Button>
            </Can>
          ))
        }
      />
      <div className="space-y-4">
        {pending && own && (
          <Notice title="This is your own request">
            You cannot approve or reject it; another user with approval rights must. You may cancel
            it.
          </Notice>
        )}
        {pending && !own && (
          <Notice>
            Approving applies the change immediately and needs step-up verification. If applying
            fails the request stays pending.
          </Notice>
        )}
        <Card className="p-5">
          <DetailGrid>
            <Field label="Status">
              <StatusBadge status={a.status} />
            </Field>
            <Field label="Requested">{formatDate(a.requestedAt, true)}</Field>
            <Field label="Requested by">
              <ShortId id={a.requestedBy} />
            </Field>
            <Field label="Decided">{formatDate(a.decidedAt, true)}</Field>
            <Field label="Decided by">
              <ShortId id={a.decidedBy} />
            </Field>
            <Field label="Decision note">{a.decisionNote}</Field>
          </DetailGrid>
        </Card>
        <Card className="space-y-3 p-5">
          <h2 className="font-bold">Request details</h2>
          <PayloadView a={a} />
          <details className="text-xs">
            <summary className="cursor-pointer text-muted">Raw payload</summary>
            <pre className="mt-2 overflow-x-auto rounded-xl bg-surface-blue p-3">
              {JSON.stringify(a.payload, null, 2)}
            </pre>
          </details>
        </Card>
      </div>
      {dlg === 'approve' && (
        <Modal open onOpenChange={(o) => !o && setDlg(null)} title="Approve request">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              m.mutate({ a: 'approve', body: note.trim() ? { note: note.trim() } : {} });
            }}
          >
            <TextAreaField
              label="Note (optional)"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDlg(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={m.isPending}>
                Approve
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {dlg === 'reject' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDlg(null)}
          title="Reject request?"
          danger
          confirmLabel="Reject"
          loading={m.isPending}
          reason={{ label: 'Note (5–500 characters)', min: 5, max: 500 }}
          onConfirm={(n) => m.mutate({ a: 'reject', body: { note: n } })}
        />
      )}
      {dlg === 'cancel' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDlg(null)}
          title="Cancel your request?"
          confirmLabel="Cancel request"
          danger
          loading={m.isPending}
          onConfirm={() => m.mutate({ a: 'cancel' })}
        />
      )}
    </>
  );
}
