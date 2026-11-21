import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileText, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import { acc, cancelApplication, fulfilRequest, getMyApplications, uploadDocument } from '../api';
import {
  APP_STEPS,
  canCancel,
  DOC_STATUS_LABEL,
  EXIT_STATUSES,
  isClosed,
  stepIndex,
  validateUpload,
} from '../logic';
import type { MyApplication } from '../types';
import type { MyApplicationSummary } from '../types-cx';
import { ListSkeleton, Page } from './common';

function Stepper({ status }: { status: string }) {
  const idx = stepIndex(status);
  const exit = (EXIT_STATUSES as string[]).includes(status);
  return (
    <div>
      <ol className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Application progress">
        {APP_STEPS.map((s, i) => {
          const state = exit ? 'off' : i < idx ? 'done' : i === idx ? 'current' : 'todo';
          return (
            <li
              key={s.key}
              aria-current={state === 'current' ? 'step' : undefined}
              className={`flex items-center gap-1.5 text-xs ${state === 'current' ? 'font-bold text-ink' : state === 'done' ? 'text-success' : 'text-muted'}`}
            >
              <span
                className={`grid size-5 place-items-center rounded-full text-[10px] ${state === 'current' ? 'bg-brand text-white' : state === 'done' ? 'bg-surface-green' : 'bg-surface-blue'}`}
              >
                {state === 'done' ? '✓' : i + 1}
              </span>
              {s.label}
              <span className="sr-only">
                {state === 'done' ? ' (done)' : state === 'current' ? ' (current)' : ''}
              </span>
            </li>
          );
        })}
      </ol>
      {exit && (
        <p className="mt-2 text-sm font-semibold text-danger">
          This application ended: {titleCase(status)}
        </p>
      )}
    </div>
  );
}

function DocRow({ app, doc }: { app: MyApplication; doc: MyApplication['documents'][number] }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const up = useMutation({
    meta: { silent: true },
    mutationFn: (f: File) => uploadDocument(app.id, doc.docType, f),
    onSuccess: () => {
      toast.success(`${titleCase(doc.docType)} uploaded`);
      setErr('');
      void qc.invalidateQueries({ queryKey: acc.apps });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Upload failed'),
  });
  const closed = isClosed(app.status);
  const done = doc.status !== 'REQUESTED' && doc.status !== 'REJECTED' && doc.status !== 'INFECTED';
  const id = `${app.id}-${doc.id}`;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div>
        <p className="text-sm font-medium">{titleCase(doc.docType)}</p>
        <p className="text-xs text-muted">
          {DOC_STATUS_LABEL[doc.status] ?? titleCase(doc.status)}
        </p>
        {err && (
          <p role="alert" className="text-xs text-danger">
            {err}
          </p>
        )}
      </div>
      <div>
        <input
          ref={ref}
          id={id}
          type="file"
          className="sr-only"
          accept="application/pdf,image/jpeg,image/png"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const bad = validateUpload(f);
            if (bad) {
              setErr(bad);
              return;
            }
            setErr('');
            up.mutate(f);
          }}
        />
        <Button
          size="sm"
          variant="outline"
          loading={up.isPending}
          disabled={closed}
          onClick={() => ref.current?.click()}
          aria-label={`${done ? 'Replace' : 'Upload'} ${titleCase(doc.docType)}`}
        >
          <Upload className="size-4" aria-hidden />
          {done ? 'Replace' : 'Upload'}
        </Button>
      </div>
    </li>
  );
}

function AppCard({ app }: { app: MyApplicationSummary }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const cancel = useMutation({
    mutationFn: () => cancelApplication(app.id),
    onSuccess: () => {
      toast.success('Application cancelled');
      setConfirm(false);
      void qc.invalidateQueries({ queryKey: acc.apps });
    },
  });
  const fulfil = useMutation({
    mutationFn: (rid: string) => fulfilRequest(app.id, rid),
    onSuccess: () => {
      toast.success('Marked as provided');
      void qc.invalidateQueries({ queryKey: acc.apps });
    },
  });
  const closed = isClosed(app.status);
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold text-ink">
            <Link className="hover:underline" to={`/account/applications/${app.id}`}>
              {app.product.name}
            </Link>
          </h2>
          <p className="text-xs text-muted">
            {app.lender?.name ?? 'Provider'} · {app.reference} · Started {formatDate(app.createdAt)}
          </p>
        </div>
        <Badge
          tone={
            app.status === 'REJECTED' || app.status === 'CANCELLED' || app.status === 'EXPIRED'
              ? 'danger'
              : app.status === 'APPROVED' || app.status === 'COMPLETED'
                ? 'success'
                : 'info'
          }
        >
          {titleCase(app.status)}
        </Badge>
      </div>
      <Stepper status={app.status} />
      <p className="text-sm">
        <span className="font-semibold text-ink">{app.statusSummary.title}.</span>{' '}
        {app.statusSummary.nextStep}
      </p>
      <Link
        className="inline-block text-sm font-semibold text-brand hover:underline"
        to={`/account/applications/${app.id}`}
      >
        View timeline and details
        {app.pendingActions > 0
          ? ` (${app.pendingActions} action${app.pendingActions > 1 ? 's' : ''} needed)`
          : ''}
      </Link>
      <p className="text-sm">
        <Link
          className="font-semibold text-brand hover:underline"
          to={`/account/applications/${app.id}/journey`}
        >
          Verification, e-Sign and mandate steps
          <span className="sr-only"> for {app.reference}</span>
        </Link>
      </p>
      {app.rejectionReason && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-danger" role="note">
          <span className="font-semibold">Reason given: </span>
          {app.rejectionReason}
        </p>
      )}
      {app.openRequests.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3">
          <p className="text-sm font-semibold text-warning">More information requested</p>
          <ul className="mt-2 space-y-2">
            {app.openRequests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{r.message}</span>
                <Button
                  size="sm"
                  variant="outline"
                  loading={fulfil.isPending && fulfil.variables === r.id}
                  disabled={closed}
                  onClick={() => fulfil.mutate(r.id)}
                >
                  I have provided this
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h3 className="text-sm font-bold">Documents</h3>
        {app.documents.length ? (
          <ul className="divide-y divide-line">
            {app.documents.map((d) => (
              <DocRow key={d.id} app={app} doc={d} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No documents are listed for this application.</p>
        )}
        <p className="mt-1 text-xs text-muted">
          {closed
            ? 'This application is closed; uploads are disabled.'
            : 'PDF, JPEG or PNG, up to 5 MB. Never upload card details or passwords.'}
        </p>
      </div>
      {canCancel(app.status) && (
        <Button variant="danger" size="sm" onClick={() => setConfirm(true)}>
          Cancel application
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Cancel this application?"
        danger
        confirmLabel="Cancel application"
        loading={cancel.isPending}
        onConfirm={() => cancel.mutate()}
        body="This stops the application. You can enquire again later, but you may need to restart."
      />
    </Card>
  );
}

export default function Applications() {
  const q = useQuery({ queryKey: acc.apps, queryFn: getMyApplications });
  return (
    <Page
      title="Applications"
      description="Track applications started with a provider and supply any documents requested."
    >
      {q.isLoading ? (
        <ListSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<FileText className="size-8 text-brand" />}
          title="No applications yet"
          body="Applications appear here once a provider starts one after your enquiry."
          action={
            <Button asChild>
              <Link to="/loans">Browse loans</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {q.data.map((a) => (
            <AppCard key={a.id} app={a} />
          ))}
        </div>
      )}
    </Page>
  );
}
