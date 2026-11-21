import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Paperclip } from 'lucide-react';
import { ConfirmDialog } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate } from '@/lib/formatting';
import * as api from './api';
import { DocStatusBadge, fmtSize } from './parts';

function ShareDialog({
  appId,
  open,
  onOpenChange,
}: {
  appId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const docs = useQuery({ queryKey: api.vq.docs, queryFn: api.listDocs, enabled: open });
  const consent = useQuery({
    queryKey: api.vq.shareConsent(appId),
    queryFn: () => api.getShareConsent(appId),
    enabled: open,
  });
  const shares = useQuery({
    queryKey: api.vq.shares(appId),
    queryFn: () => api.listShares(appId),
    enabled: open,
  });
  const [pick, setPick] = useState('');
  const [agree, setAgree] = useState(false);
  const share = useMutation({
    mutationFn: () =>
      api.shareDoc(appId, {
        documentId: pick,
        consent: true,
        consentVersion: consent.data!.version,
      }),
    onSuccess: () => {
      toast.success('Document shared with this application');
      setPick('');
      setAgree(false);
      void qc.invalidateQueries({ queryKey: api.vq.shares(appId) });
      void qc.invalidateQueries({ queryKey: api.vq.docs });
      void qc.invalidateQueries({ queryKey: ['account', 'apps'] });
      onOpenChange(false);
    },
  });
  const live = new Set(
    (shares.data ?? []).filter((s) => s.status === 'SHARED').map((s) => s.documentId),
  );
  const eligible = (docs.data ?? []).filter((d) => d.status === 'ACTIVE' && !live.has(d.id));
  const loading = docs.isLoading || consent.isLoading || shares.isLoading;
  const failed = docs.error ?? consent.error ?? shares.error;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Share a document from your vault"
      description="Choose one document. It is attached to this application only."
      side
    >
      {loading ? (
        <div role="status" aria-label="Loading">
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : failed ? (
        <ErrorState
          error={failed}
          onRetry={() => {
            void docs.refetch();
            void consent.refetch();
            void shares.refetch();
          }}
        />
      ) : eligible.length === 0 ? (
        <p className="text-sm">
          You have no other active documents to share.{' '}
          <Link className="font-semibold text-brand hover:underline" to="/account/vault">
            Add one to your vault
          </Link>
          .
        </p>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (pick && agree) share.mutate();
          }}
        >
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-navy">Document</legend>
            {eligible.map((d) => (
              <label
                key={d.id}
                className="flex items-start gap-2 rounded-lg border border-line p-3 text-sm"
              >
                <input
                  type="radio"
                  name="vault-doc"
                  className="mt-1 size-4"
                  value={d.id}
                  checked={pick === d.id}
                  onChange={() => setPick(d.id)}
                />
                <span>
                  <span className="font-medium">{api.kindLabel(d.kind)}</span>
                  {d.label ? `, ${d.label}` : ''}
                  <span className="block text-xs text-muted">
                    {fmtSize(d.sizeBytes)} · Added {formatDate(d.createdAt)}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="rounded-lg border border-line bg-surface-blue/60 p-3">
            <p className="text-sm font-bold">Consent (version {consent.data?.version})</p>
            <p className="mt-1 text-sm">{consent.data?.text}</p>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
            />
            I agree to share this document with this application.
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={share.isPending} disabled={!pick || !agree}>
              Share document
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** Documents from the vault attached to one application. `closed` disables new shares (withdrawing stays available). */
export default function VaultShareSection({ appId, closed }: { appId: string; closed: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: api.vq.shares(appId), queryFn: () => api.listShares(appId) });
  const [open, setOpen] = useState(false);
  const [revoke, setRevoke] = useState<string | null>(null);
  const rev = useMutation({
    mutationFn: (shareId: string) => api.revokeShare(appId, shareId),
    onSuccess: () => {
      toast.success('Document withdrawn from this application');
      setRevoke(null);
      void qc.invalidateQueries({ queryKey: api.vq.shares(appId) });
      void qc.invalidateQueries({ queryKey: api.vq.docs });
      void qc.invalidateQueries({ queryKey: ['account', 'apps'] });
    },
  });
  const live = (q.data ?? []).filter((s) => s.status === 'SHARED');
  return (
    <Card className="p-5" role="region" aria-labelledby="vault-share-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="vault-share-h" className="font-bold text-navy">
          Documents from your vault
        </h2>
        <Button size="sm" variant="outline" disabled={closed} onClick={() => setOpen(true)}>
          <Paperclip className="size-4" aria-hidden />
          Share from vault
        </Button>
      </div>
      {q.isLoading ? (
        <div role="status" aria-label="Loading" className="mt-3">
          <Skeleton className="h-10 rounded-lg" />
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : live.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          Nothing shared yet. Reuse a document you already uploaded instead of uploading it again.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {live.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <span>
                <span className="font-medium">{api.kindLabel(s.kind)}</span>{' '}
                <DocStatusBadge status="ACTIVE" />{' '}
                <span className="text-xs text-muted">Shared {formatDate(s.sharedAt)}</span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRevoke(s.id)}
                aria-label={`Withdraw ${api.kindLabel(s.kind)} from this application`}
              >
                Withdraw
              </Button>
            </li>
          ))}
        </ul>
      )}
      {(q.data ?? []).some((s) => s.status === 'REVOKED') && (
        <p className="mt-2 text-xs text-muted">
          <Badge tone="neutral">Withdrawn</Badge>{' '}
          {(q.data ?? []).filter((s) => s.status === 'REVOKED').length} earlier share(s) were
          withdrawn.
        </p>
      )}
      <ShareDialog appId={appId} open={open} onOpenChange={setOpen} />
      <ConfirmDialog
        open={!!revoke}
        onOpenChange={(o) => !o && setRevoke(null)}
        title="Withdraw this document?"
        danger
        confirmLabel="Withdraw"
        loading={rev.isPending}
        onConfirm={() => revoke && rev.mutate(revoke)}
        body="The copy attached to this application is removed. The original stays in your vault, and you can share it again later."
      />
    </Card>
  );
}
