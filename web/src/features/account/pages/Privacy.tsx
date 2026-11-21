import { useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '@/lib/api/client';
import { Badge, Card, SelectField, TextAreaField } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import {
  acc,
  createPrivacyRequest,
  getConsents,
  getCurrentConsent,
  getPrivacyRequests,
  setConsent,
} from '../api';
import type { PrivacyType } from '../types';
import { ListSkeleton, Page } from './common';

const PURPOSES = ['MARKETING_COMMS', 'PARTNER_SHARING'];
const TYPES: { value: PrivacyType; label: string }[] = [
  { value: 'ACCESS', label: 'Access a copy of my data' },
  { value: 'CORRECTION', label: 'Correct my data' },
  { value: 'WITHDRAW_CONSENT', label: 'Withdraw consent' },
  { value: 'DELETION', label: 'Delete my account and data' },
];

function Consents() {
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: acc.consents, queryFn: getConsents });
  const current = useQueries({
    queries: PURPOSES.map((p) => ({
      queryKey: acc.consentCurrent(p),
      queryFn: () => getCurrentConsent(p),
      staleTime: 0,
    })),
  });
  const [note, setNote] = useState('');
  const m = useMutation({
    meta: { silent: true },
    mutationFn: setConsent,
    onSuccess: () => {
      setNote('');
      toast.success('Preference saved');
      void qc.invalidateQueries({ queryKey: acc.consents });
      void qc.invalidateQueries({ queryKey: acc.me });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) {
        setNote('The consent text changed. Please read the updated text and choose again.');
        void qc.invalidateQueries({ queryKey: ['account', 'consent-current'] });
      } else toast.error(e instanceof Error ? e.message : 'Could not save');
    },
  });
  if (mine.isLoading) return <ListSkeleton rows={2} />;
  if (mine.isError) return <ErrorState error={mine.error} onRetry={() => mine.refetch()} />;
  const others = (mine.data ?? []).filter((c) => !PURPOSES.includes(c.purpose));
  return (
    <div className="space-y-3">
      {note && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-warning">
          {note}
        </p>
      )}
      {PURPOSES.map((p, i) => {
        const cur = current[i]?.data;
        const rec = mine.data?.find((c) => c.purpose === p);
        const stale = rec && cur && rec.version !== cur.version;
        return (
          <Card key={p} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-ink">{titleCase(p)}</h3>
              <Badge tone={rec?.granted ? 'success' : 'neutral'}>
                {rec ? (rec.granted ? 'Allowed' : 'Not allowed') : 'Not set'}
              </Badge>
            </div>
            {rec && (
              <p className="text-xs text-muted">
                Last changed {formatDate(rec.at, true)} (text version {rec.version})
                {stale ? '. The text has since been updated.' : ''}
              </p>
            )}
            {current[i]?.isLoading ? (
              <p className="mt-2 text-sm text-muted">Loading…</p>
            ) : cur ? (
              <>
                <p className="mt-2 whitespace-pre-line text-sm text-ink">{cur.text}</p>
                <div className="mt-3 flex gap-2">
                  <Button
                    size="sm"
                    variant={rec?.granted && !stale ? 'outline' : 'primary'}
                    loading={m.isPending}
                    disabled={!!rec?.granted && !stale}
                    onClick={() => m.mutate({ purpose: p, granted: true, version: cur.version })}
                  >
                    Allow
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={m.isPending}
                    disabled={rec?.granted === false}
                    onClick={() => m.mutate({ purpose: p, granted: false, version: cur.version })}
                  >
                    Withdraw
                  </Button>
                </div>
              </>
            ) : (
              <p className="mt-2 text-sm text-muted">
                No consent text is currently published for this purpose, so it cannot be changed
                right now.
              </p>
            )}
          </Card>
        );
      })}
      {others.map((c) => (
        <Card key={c.purpose} className="flex items-center justify-between p-4">
          <span className="text-sm">
            {titleCase(c.purpose)} (v{c.version})
          </span>
          <Badge tone={c.granted ? 'success' : 'neutral'}>
            {c.granted ? 'Allowed' : 'Not allowed'}
          </Badge>
        </Card>
      ))}
    </div>
  );
}

function Requests() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: acc.privacy, queryFn: getPrivacyRequests });
  const [type, setType] = useState<PrivacyType>('ACCESS');
  const [details, setDetails] = useState('');
  const [confirm, setConfirm] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      createPrivacyRequest({ type, ...(details.trim() ? { details: details.trim() } : {}) }),
    onSuccess: (r) => {
      toast.success(`Request received. We aim to respond by ${formatDate(r.dueAt)}.`);
      setDetails('');
      setConfirm(false);
      void qc.invalidateQueries({ queryKey: acc.privacy });
    },
    onError: () => setConfirm(false),
  });
  const submit = () => (type === 'DELETION' ? setConfirm(true) : create.mutate());
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <SelectField
            label="Request type"
            value={type}
            onChange={(e) => setType(e.target.value as PrivacyType)}
            options={TYPES}
          />
          <TextAreaField
            label="Details (optional)"
            maxLength={1000}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            hint={`${details.length}/1000`}
          />
          <Button type="submit" loading={create.isPending}>
            Submit request
          </Button>
        </form>
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          danger
          title="Delete your account and data?"
          confirmLabel="Request deletion"
          loading={create.isPending}
          onConfirm={() => create.mutate()}
          body="This asks us to anonymise your account and enquiries. It cannot be undone once completed. Deletion may be delayed or declined while you have applications in progress."
        />
      </Card>
      {q.isLoading ? (
        <ListSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState compact error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <p className="text-sm text-muted">You have not made any privacy requests.</p>
      ) : (
        <ul className="space-y-2">
          {q.data.map((r) => (
            <li key={r.id}>
              <Card className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <div>
                  <p className="font-semibold text-ink">{titleCase(r.type)}</p>
                  <p className="text-xs text-muted">
                    Made {formatDate(r.createdAt)} · due {formatDate(r.dueAt)}
                    {r.completedAt ? ` · completed ${formatDate(r.completedAt)}` : ''}
                  </p>
                </div>
                <Badge
                  tone={
                    r.status === 'COMPLETED'
                      ? 'success'
                      : r.status === 'REJECTED'
                        ? 'danger'
                        : 'warning'
                  }
                >
                  {titleCase(r.status)}
                </Badge>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Privacy() {
  return (
    <Page
      title="Consents & privacy"
      description="Control how we use your data and exercise your privacy rights."
    >
      <h2 className="mb-3 text-lg font-bold">Consents</h2>
      <Consents />
      <h2 className="mb-3 mt-8 text-lg font-bold">Privacy requests</h2>
      <Requests />
    </Page>
  );
}
