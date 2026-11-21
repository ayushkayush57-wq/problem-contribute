import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Mail, Phone, Upload } from 'lucide-react';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { ApiError } from '@/lib/api/client';
import { formatDate, titleCase } from '@/lib/formatting';
import { acc, cancelApplication, fulfilRequest, uploadDocument } from '../api';
import { cx, getApplication } from '../api-cx';
import { canCancel, isClosed, validateUpload } from '../logic';
import type { ApplicationTracker, ChecklistDoc } from '../types-cx';
import { ListSkeleton, Page } from './common';
import { ApplicationDocuments } from './ApplicationDocuments';
import VaultShareSection from '@/features/vault/VaultShareSection';

const DONE = new Set(['COMPLETED', 'DISBURSED', 'POLICY_ISSUED', 'APPROVED']);
const BAD = new Set(['REJECTED', 'CANCELLED', 'EXPIRED']);

export function statusTone(status: string): 'danger' | 'success' | 'info' {
  return BAD.has(status) ? 'danger' : DONE.has(status) ? 'success' : 'info';
}

function Timeline({ entries }: { entries: ApplicationTracker['timeline'] }) {
  if (!entries.length) return <p className="text-sm text-muted">No history yet.</p>;
  return (
    <ol className="relative space-y-4 border-l border-line pl-5" aria-label="Application history">
      {entries.map((t, i) => (
        <li key={`${t.at}-${i}`} className="relative">
          <span
            aria-hidden
            className={`absolute -left-[1.62rem] top-1.5 size-2.5 rounded-full ${i === entries.length - 1 ? 'bg-brand ring-4 ring-brand/20' : 'bg-line'}`}
          />
          <p className="text-sm font-semibold text-ink">
            {t.title}
            {i === entries.length - 1 && <span className="sr-only"> (latest)</span>}
          </p>
          <p className="text-xs text-muted">
            <time dateTime={t.at}>{formatDate(t.at, true)}</time>
          </p>
          {t.description && <p className="mt-1 text-sm">{t.description}</p>}
        </li>
      ))}
    </ol>
  );
}

function ChecklistRow({ app, doc }: { app: ApplicationTracker; doc: ChecklistDoc }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const up = useMutation({
    meta: { silent: true },
    mutationFn: (f: File) => uploadDocument(app.id, doc.docType, f),
    onSuccess: () => {
      toast.success(`${titleCase(doc.docType)} uploaded`);
      setErr('');
      void qc.invalidateQueries({ queryKey: cx.app(app.id) });
      void qc.invalidateQueries({ queryKey: cx.tasks });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Upload failed'),
  });
  const closed = isClosed(app.status);
  const needs = ['REQUESTED', 'REJECTED', 'INFECTED'].includes(doc.status);
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{titleCase(doc.docType)}</p>
        <p className="text-xs text-muted">{doc.statusLabel}</p>
        {doc.rejectionReason && (
          <p role="note" className="mt-1 rounded bg-red-50 p-2 text-xs text-danger">
            <span className="font-semibold">Why: </span>
            {doc.rejectionReason}
          </p>
        )}
        {err && (
          <p role="alert" className="text-xs text-danger">
            {err}
          </p>
        )}
      </div>
      <div>
        <input
          ref={ref}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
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
          variant={needs ? 'primary' : 'outline'}
          loading={up.isPending}
          disabled={closed}
          onClick={() => ref.current?.click()}
          aria-label={`${needs ? 'Upload' : 'Replace'} ${titleCase(doc.docType)}`}
        >
          <Upload className="size-4" aria-hidden />
          {needs ? 'Upload' : 'Replace'}
        </Button>
      </div>
    </li>
  );
}

export default function ApplicationDetail() {
  const id = useParams().id ?? '';
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cx.app(id), queryFn: () => getApplication(id), retry: false });
  const [confirm, setConfirm] = useState(false);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: cx.app(id) });
    void qc.invalidateQueries({ queryKey: acc.apps });
    void qc.invalidateQueries({ queryKey: cx.tasks });
  };
  const cancel = useMutation({
    mutationFn: () => cancelApplication(id),
    onSuccess: () => {
      toast.success('Application cancelled');
      setConfirm(false);
      invalidate();
    },
  });
  const fulfil = useMutation({
    mutationFn: (rid: string) => fulfilRequest(id, rid),
    onSuccess: () => {
      toast.success('Marked as provided');
      invalidate();
    },
  });

  if (q.isLoading)
    return (
      <Page title="Application">
        <ListSkeleton rows={4} />
      </Page>
    );
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <Page title="Application">
        <EmptyState
          title="Application not found"
          body="It may belong to another account or no longer exist."
          action={
            <Button asChild>
              <Link to="/account/applications">Back to applications</Link>
            </Button>
          }
        />
      </Page>
    );
  if (q.isError || !q.data)
    return (
      <Page title="Application">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Page>
    );
  const a = q.data;
  const closed = isClosed(a.status);
  const care = a.lender?.customerCare;
  return (
    <Page
      title={a.product.name}
      description={`${a.lender?.name ?? 'Provider'} · Reference ${a.reference}`}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/account/applications">
            <ArrowLeft className="size-4" aria-hidden />
            All applications
          </Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          <Card className="space-y-2 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={statusTone(a.status)}>{a.statusSummary.title}</Badge>
              <span className="text-xs text-muted">
                Started {formatDate(a.createdAt)} · Updated {formatDate(a.updatedAt)}
              </span>
            </div>
            <p className="text-sm">{a.statusSummary.explanation}</p>
            <p className="rounded-lg bg-surface-blue p-3 text-sm">
              <span className="font-semibold text-ink">What happens next: </span>
              {a.statusSummary.nextStep}
            </p>
            <p className="text-xs text-muted">{a.sla.text}</p>
            {a.rejectionReason && (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-danger" role="note">
                <span className="font-semibold">Reason shared by the provider: </span>
                {a.rejectionReason}
              </p>
            )}
          </Card>

          {a.openRequests.length > 0 && (
            <Card className="border-amber-300 bg-amber-50 p-5">
              <h2 className="text-sm font-bold text-warning">More information requested</h2>
              <ul className="mt-2 space-y-3">
                {a.openRequests.map((r) => (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <span>
                      {r.message}
                      <span className="block text-xs text-muted">
                        Asked {formatDate(r.createdAt)}
                      </span>
                    </span>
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
            </Card>
          )}

          <Card className="p-5">
            <h2 className="font-bold text-ink">Document checklist</h2>
            {a.documentChecklist.length ? (
              <ul className="divide-y divide-line">
                {a.documentChecklist.map((d) => (
                  <ChecklistRow key={d.id} app={a} doc={d} />
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">
                No documents have been requested for this application.
              </p>
            )}
            <p className="mt-2 text-xs text-muted">
              {closed
                ? 'This application is closed; uploads are disabled.'
                : 'PDF, JPEG or PNG, up to 5 MB. Never upload card details or passwords.'}
            </p>
          </Card>

          <ApplicationDocuments applicationId={a.id} />
          <VaultShareSection appId={a.id} closed={closed} />

          <Card className="p-5">
            <h2 className="mb-3 font-bold text-ink">Timeline</h2>
            <Timeline entries={a.timeline} />
          </Card>
        </div>

        <aside className="space-y-5">
          <Card className="space-y-2 p-5 text-sm">
            <h2 className="font-bold text-ink">Provider contact</h2>
            <p>{a.lender?.name ?? 'Provider'}</p>
            {care && (care.phone || care.email || care.url) ? (
              <ul className="space-y-1">
                {care.phone && (
                  <li className="flex items-center gap-2">
                    <Phone className="size-4 text-brand" aria-hidden />
                    <span>{care.phone}</span>
                  </li>
                )}
                {care.email && (
                  <li className="flex items-center gap-2">
                    <Mail className="size-4 text-brand" aria-hidden />
                    <a className="text-brand hover:underline" href={`mailto:${care.email}`}>
                      {care.email}
                    </a>
                  </li>
                )}
                {care.url && /^https?:\/\//.test(care.url) && (
                  <li>
                    <a
                      className="text-brand hover:underline"
                      href={care.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Provider help page<span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </li>
                )}
              </ul>
            ) : (
              <p className="text-xs text-muted">
                The provider has not published customer care details. Use Support if you need help.
              </p>
            )}
            <Link
              className="block text-xs font-semibold text-brand hover:underline"
              to="/account/support"
            >
              Contact Fincaploan support
            </Link>
          </Card>
          <Card className="space-y-2 p-5 text-sm">
            <Link
              className="font-semibold text-brand hover:underline"
              to={`/products/${a.product.slug}`}
            >
              View product
            </Link>
            <p>
              <Link
                className="font-semibold text-brand hover:underline"
                to={`/account/applications/${a.id}/journey`}
              >
                Verification, e-Sign and mandate steps
              </Link>
            </p>
            {['COMPLETED', 'DISBURSED', 'POLICY_ISSUED'].includes(a.status) && (
              <p>
                <Link
                  className="font-semibold text-brand hover:underline"
                  to={`/account/reviews?application=${a.id}`}
                >
                  Review your experience
                </Link>
              </p>
            )}
            {canCancel(a.status) && (
              <Button variant="danger" size="sm" onClick={() => setConfirm(true)}>
                Cancel application
              </Button>
            )}
          </Card>
        </aside>
      </div>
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
    </Page>
  );
}
