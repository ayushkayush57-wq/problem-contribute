import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog, DetailGrid, Field, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { SelectField, TextAreaField } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Can } from '@/lib/auth/guards';
import { formatDate, titleCase } from '@/lib/formatting';
import { appAction, docDownloadUrl, getApp, keys } from './api';
import { applicationTransitionOptions } from './lib';
import { QueryBoundary, Section, ShortId } from './shared';
import type { AppDetail } from './types';

function useAppMutation<A>(
  id: string,
  fn: (a: A) => Promise<unknown>,
  ok: string,
  done?: () => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(ok);
      void qc.invalidateQueries({ queryKey: keys.app(id) });
      void qc.invalidateQueries({ queryKey: keys.apps });
      done?.();
    },
  });
}

function StatusChange({ app }: { app: AppDetail }) {
  const { can } = useAuth();
  const opts = applicationTransitionOptions(app.status, {
    canOverride: can('leads:override_partner_status'),
  });
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [evidence, setEvidence] = useState('');
  const [rej, setRej] = useState('');
  const sel = opts.find((o) => o.to === to);
  const m = useAppMutation(
    app.id,
    () =>
      appAction(app.id, 'status', {
        to,
        evidence: sel?.needsEvidence ? evidence.trim() : undefined,
        rejectionReason: sel?.needsRejectionReason ? rej.trim() : undefined,
      }),
    'Status updated',
    () => {
      setOpen(false);
      setTo('');
      setEvidence('');
      setRej('');
    },
  );
  const bad =
    !sel ||
    (sel.needsEvidence && evidence.trim().length < 10) ||
    (sel.needsRejectionReason && rej.trim().length < 3);
  return (
    <>
      <Button variant="outline" size="sm" disabled={!opts.length} onClick={() => setOpen(true)}>
        Change status
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Change application status"
        description="Statuses reported by the provider can only be set with an override permission and written evidence."
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!bad) m.mutate(undefined);
          }}
        >
          <SelectField
            label="New status"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="Select…"
            options={opts.map((o) => ({ value: o.to, label: titleCase(o.to) }))}
          />
          {sel?.needsEvidence && (
            <TextAreaField
              label="Evidence"
              required
              hint="At least 10 characters. Audited as an admin override."
              value={evidence}
              maxLength={500}
              onChange={(e) => setEvidence(e.target.value)}
            />
          )}
          {sel?.needsRejectionReason && (
            <TextAreaField
              label="Rejection reason"
              required
              hint="3 to 300 characters"
              value={rej}
              maxLength={300}
              onChange={(e) => setRej(e.target.value)}
            />
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={m.isPending} disabled={bad}>
              Update
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export default function ApplicationDetailPage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: keys.app(id), queryFn: () => getApp(id) });
  const [review, setReview] = useState<{ docId: string; verdict: 'VERIFIED' | 'REJECTED' } | null>(
    null,
  );
  const [msg, setMsg] = useState('');
  const reviewM = useAppMutation(
    id,
    (v: { note?: string }) =>
      appAction(id, `documents/${review?.docId}/review`, {
        verdict: review?.verdict,
        note: v.note,
      }),
    'Document reviewed',
    () => setReview(null),
  );
  const info = useAppMutation(
    id,
    () => appAction(id, 'info-requests', { message: msg.trim() }),
    'Information request sent to customer',
    () => setMsg(''),
  );
  const dl = useMutation({
    mutationFn: (docId: string) => docDownloadUrl(id, docId),
    onSuccess: (r) => {
      toast.info(`Link valid for ${Math.round(r.expiresInSeconds / 60)} min; download is audited.`);
      window.open(r.url, '_blank', 'noopener,noreferrer');
    },
  });
  return (
    <QueryBoundary q={q} rows={6}>
      {(a) => (
        <div className="space-y-5">
          <PageHeader
            title={a.reference}
            breadcrumbs={[
              { label: 'Applications', to: '/admin/applications' },
              { label: a.reference },
            ]}
            actions={
              <>
                <StatusBadge status={a.status} />
                <Can perm="applications:manage">
                  <StatusChange app={a} />
                </Can>
              </>
            }
          />
          <Section title="Overview">
            <DetailGrid>
              <Field label="Public id">
                <span className="font-mono">{a.publicId}</span>
              </Field>
              <Field label="Lead">
                <Link className="text-brand-deep underline" to={`/admin/leads/${a.leadId}`}>
                  Open lead
                </Link>
              </Field>
              <Field label="Partner reference">{a.partnerRef}</Field>
              <Field label="Verification">{titleCase(a.verificationStatus)}</Field>
              <Field label="Product">
                <ShortId id={a.productId} />
              </Field>
              <Field label="Partner">
                <ShortId id={a.partnerId} />
              </Field>
              <Field label="Created">{formatDate(a.createdAt, true)}</Field>
              <Field label="Updated">{formatDate(a.updatedAt, true)}</Field>
              {a.rejectionReason && <Field label="Rejection reason">{a.rejectionReason}</Field>}
            </DetailGrid>
          </Section>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Section title="Documents">
              {a.documents.length === 0 ? (
                <p className="text-sm text-muted">No documents requested.</p>
              ) : (
                <ul className="space-y-3">
                  {a.documents.map((d) => (
                    <li key={d.id} className="rounded-xl border border-line p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{titleCase(d.docType)}</span>
                        <StatusBadge status={d.status} />
                      </div>
                      <p className="text-xs text-muted">
                        {d.filename ?? 'Not uploaded'}
                        {d.sizeBytes ? ` · ${(d.sizeBytes / 1024).toFixed(0)} KB` : ''}
                      </p>
                      {d.reviewNote && <p className="text-xs">Note: {d.reviewNote}</p>}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {['UPLOADED', 'VERIFIED'].includes(d.status) && (
                          <Can perm="applications:documents">
                            <Button
                              size="sm"
                              variant="outline"
                              loading={dl.isPending && dl.variables === d.id}
                              onClick={() => dl.mutate(d.id)}
                            >
                              Download
                            </Button>
                          </Can>
                        )}
                        {d.status === 'UPLOADED' && (
                          <Can perm="applications:manage">
                            <Button
                              size="sm"
                              onClick={() => setReview({ docId: d.id, verdict: 'VERIFIED' })}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => setReview({ docId: d.id, verdict: 'REJECTED' })}
                            >
                              Reject
                            </Button>
                          </Can>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Information requests">
              {a.infoRequests.length === 0 ? (
                <p className="mb-3 text-sm text-muted">None.</p>
              ) : (
                <ul className="mb-3 space-y-2 text-sm">
                  {a.infoRequests.map((r) => (
                    <li key={r.id} className="rounded-xl bg-surface-blue p-3">
                      <div className="flex justify-between">
                        <StatusBadge status={r.status} />
                        <span className="text-xs text-muted">{formatDate(r.createdAt, true)}</span>
                      </div>
                      <p className="mt-1">{r.message}</p>
                    </li>
                  ))}
                </ul>
              )}
              <Can perm="applications:manage">
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (msg.trim().length >= 5) info.mutate(undefined);
                  }}
                >
                  <TextAreaField
                    label="Ask the customer for information"
                    hint="5 to 1000 characters. The customer is notified by SMS."
                    maxLength={1000}
                    value={msg}
                    onChange={(e) => setMsg(e.target.value)}
                  />
                  <Button
                    size="sm"
                    type="submit"
                    loading={info.isPending}
                    disabled={msg.trim().length < 5}
                  >
                    Send request
                  </Button>
                </form>
              </Can>
            </Section>
          </div>
          <Section title="Status timeline">
            <ol className="space-y-3 border-l-2 border-line pl-4">
              {[...a.events].reverse().map((e) => (
                <li key={e.id} className="text-sm">
                  <p className="font-semibold">
                    {e.fromStatus ? titleCase(e.fromStatus) : 'Start'} → {titleCase(e.toStatus)}
                  </p>
                  <p className="text-xs text-muted">
                    {formatDate(e.createdAt, true)} · {titleCase(e.provenance)} ·{' '}
                    <ShortId id={e.actorId} />
                  </p>
                  {e.evidence && <p className="text-xs">Evidence: {e.evidence}</p>}
                </li>
              ))}
            </ol>
          </Section>
          <ConfirmDialog
            open={!!review}
            onOpenChange={(o) => !o && setReview(null)}
            danger={review?.verdict === 'REJECTED'}
            loading={reviewM.isPending}
            title={
              review?.verdict === 'VERIFIED' ? 'Approve this document?' : 'Reject this document?'
            }
            confirmLabel={review?.verdict === 'VERIFIED' ? 'Approve' : 'Reject'}
            reason={
              review?.verdict === 'REJECTED'
                ? { label: 'Reason shown to the customer', min: 3, max: 500 }
                : undefined
            }
            onConfirm={(note) => reviewM.mutate({ note })}
          />
        </div>
      )}
    </QueryBoundary>
  );
}
