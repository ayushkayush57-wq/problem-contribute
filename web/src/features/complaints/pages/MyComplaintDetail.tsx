import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, TextAreaField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ErrorState } from '@/components/feedback/feedback';
import { ListSkeleton, Page } from '@/features/account/pages/common';
import { ApiError } from '@/lib/api/client';
import { formatDate } from '@/lib/formatting';
import { ck, escalate, getMine, rate, reopen, sendMessage } from '../api';
import { ComplaintStatusBadge, ComplaintTimeline, GrievanceOfficerCard } from '../shared';

function ReasonModal({
  open,
  onClose,
  title,
  label,
  cta,
  onSubmit,
  pending,
  error,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  label: string;
  cta: string;
  onSubmit: (t: string) => void;
  pending: boolean;
  error?: string;
}) {
  const [text, setText] = useState('');
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title={title}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length >= 5 && !pending) onSubmit(text.trim());
        }}
      >
        <TextAreaField
          label={label}
          required
          minLength={5}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={pending} disabled={text.trim().length < 5}>
            {cta}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function MyComplaintDetail() {
  const id = useParams().id ?? '';
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ck.one(id), queryFn: () => getMine(id), retry: false });
  const [msg, setMsg] = useState('');
  const [dlg, setDlg] = useState<'reopen' | 'escalate' | null>(null);
  const done = (m: string) => {
    toast.success(m);
    setDlg(null);
    setMsg('');
    void qc.invalidateQueries({ queryKey: ck.one(id) });
    void qc.invalidateQueries({ queryKey: ck.mine });
  };
  const send = useMutation({
    mutationFn: () => sendMessage(id, msg.trim()),
    onSuccess: () => done('Message sent'),
  });
  const re = useMutation({
    meta: { silent: true },
    mutationFn: (t: string) => reopen(id, t),
    onSuccess: () => done('Complaint reopened'),
  });
  const es = useMutation({
    meta: { silent: true },
    mutationFn: (t: string) => escalate(id, t),
    onSuccess: () => done('Escalated to the grievance officer'),
  });
  const star = useMutation({
    mutationFn: (n: number) => rate(id, n),
    onSuccess: () => done('Thank you for your feedback'),
  });

  if (q.isLoading)
    return (
      <Page title="Complaint">
        <ListSkeleton rows={3} />
      </Page>
    );
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <Page title="Complaint">
        <EmptyState
          title="Complaint not found"
          body="It may belong to another account."
          action={
            <Button asChild>
              <Link to="/account/complaints">Back to complaints</Link>
            </Button>
          }
        />
      </Page>
    );
  if (q.isError || !q.data)
    return (
      <Page title="Complaint">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Page>
    );
  const c = q.data;
  return (
    <Page
      title={c.subject}
      description={`${c.categoryLabel} · reference ${c.id}`}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to="/account/complaints">
            <ArrowLeft className="size-4" aria-hidden />
            All complaints
          </Link>
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          <Card className="space-y-2 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <ComplaintStatusBadge status={c.status} />
              <span className="text-xs text-muted">
                Filed {formatDate(c.openedAt)} · response due {formatDate(c.slaDueAt)}
                {c.slaBreached ? ' (overdue)' : ''}
              </span>
            </div>
            {c.body && <p className="whitespace-pre-line text-sm">{c.body}</p>}
            {c.resolution && (
              <p className="rounded-lg bg-surface-blue p-3 text-sm">
                <span className="font-semibold text-ink">Our response: </span>
                {c.resolution}
              </p>
            )}
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-bold text-ink">Timeline</h2>
            <ComplaintTimeline entries={c.timeline} />
          </Card>
          {c.canMessage && (
            <Card className="p-5">
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (msg.trim().length >= 2) send.mutate();
                }}
              >
                <TextAreaField
                  label="Add a message"
                  maxLength={2000}
                  value={msg}
                  onChange={(e) => setMsg(e.target.value)}
                  hint="Anything new that helps us. Please do not share OTPs, passwords or card numbers."
                />
                <Button
                  type="submit"
                  size="sm"
                  loading={send.isPending}
                  disabled={msg.trim().length < 2}
                >
                  Send message
                </Button>
              </form>
            </Card>
          )}
        </div>
        <aside className="space-y-5">
          <Card className="space-y-3 p-5 text-sm">
            <h2 className="font-bold text-ink">What you can do</h2>
            {c.canReopen && (
              <Button size="sm" variant="outline" onClick={() => setDlg('reopen')}>
                Reopen this complaint
              </Button>
            )}
            {c.canEscalate && (
              <Button size="sm" variant="outline" onClick={() => setDlg('escalate')}>
                Escalate to the grievance officer
              </Button>
            )}
            {!c.canReopen && !c.canEscalate && !c.canMessage && (
              <p className="text-xs text-muted">Nothing needed from you right now.</p>
            )}
            {c.canRate && (
              <fieldset className="space-y-1">
                <legend className="text-xs font-medium text-ink">
                  How satisfied are you with the outcome?
                </legend>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Button
                      key={n}
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`${n} out of 5`}
                      loading={star.isPending && star.variables === n}
                      onClick={() => star.mutate(n)}
                    >
                      {n}
                    </Button>
                  ))}
                </div>
              </fieldset>
            )}
            {c.csat != null && (
              <p className="text-xs text-muted">You rated the outcome {c.csat} out of 5.</p>
            )}
          </Card>
          {c.grievanceOfficer && (
            <Card className="space-y-2 p-5">
              <h2 className="font-bold text-ink">Grievance officer</h2>
              <GrievanceOfficerCard officer={c.grievanceOfficer} />
            </Card>
          )}
        </aside>
      </div>
      <ReasonModal
        open={dlg === 'reopen'}
        onClose={() => setDlg(null)}
        title="Reopen this complaint"
        label="Why are you reopening it?"
        cta="Reopen"
        pending={re.isPending}
        onSubmit={(t) => re.mutate(t)}
        error={re.error instanceof Error ? re.error.message : undefined}
      />
      <ReasonModal
        open={dlg === 'escalate'}
        onClose={() => setDlg(null)}
        title="Escalate to the grievance officer"
        label="What would you like the grievance officer to look at?"
        cta="Escalate"
        pending={es.isPending}
        onSubmit={(t) => es.mutate(t)}
        error={es.error instanceof Error ? es.error.message : undefined}
      />
    </Page>
  );
}
