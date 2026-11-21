import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, TextAreaField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { StatusBadge } from '@/components/admin/kit';
import { formatDate } from '@/lib/formatting';
import { applyToCampaign, fetchCampaigns, fetchMe, qk } from '../api';
import { campaignAction } from '../logic';
import type { PortalCampaign } from '../types';
import { PortalHeader, QueryView } from '../ui';

function ApplyModal({
  campaign,
  accept,
  onClose,
}: {
  campaign: PortalCampaign | null;
  accept: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [pitch, setPitch] = useState('');
  const m = useMutation({
    meta: { silent: true },
    mutationFn: () => applyToCampaign(campaign!.id, accept ? undefined : pitch),
    onSuccess: () => {
      toast.success(accept ? 'Invitation accepted. Awaiting admin approval.' : 'Application sent.');
      setPitch('');
      void qc.invalidateQueries({ queryKey: qk.campaigns });
      onClose();
    },
  });
  return (
    <Modal
      open={!!campaign}
      onOpenChange={(o) => {
        if (!o) {
          m.reset();
          onClose();
        }
      }}
      title={accept ? 'Accept invitation' : 'Apply to promote'}
      description={campaign?.name}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!m.isPending) m.mutate();
        }}
      >
        {accept ? (
          <p className="text-sm text-ink">
            Accepting moves you to “applied”. An administrator still has to approve you before you
            can create links.
          </p>
        ) : (
          <TextAreaField
            label="Pitch (optional)"
            maxLength={1000}
            rows={4}
            hint={`${pitch.length}/1000. Tell us how you would promote this campaign.`}
            value={pitch}
            onChange={(e) => setPitch(e.target.value)}
          />
        )}
        {m.isError && (
          <p role="alert" className="text-sm text-danger">
            {m.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            {accept ? 'Accept invitation' : 'Send application'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Campaigns() {
  const q = useQuery({ queryKey: qk.campaigns, queryFn: fetchCampaigns });
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const [target, setTarget] = useState<{ c: PortalCampaign; accept: boolean } | null>(null);
  const active = me.data?.status === 'ACTIVE';
  return (
    <>
      <PortalHeader
        title="Campaigns"
        description="Open and upcoming campaigns. Commission terms are agreed with our team and are not shown here."
      />
      <QueryView q={q}>
        {q.data &&
          (q.data.length === 0 ? (
            <EmptyState
              title="No open campaigns"
              body="Check back soon. New campaigns appear here when they go live."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {q.data.map((c) => {
                const a = campaignAction(c, active);
                return (
                  <Card
                    key={c.id}
                    className="relative flex min-w-0 flex-col gap-3 overflow-hidden p-5 transition-transform hover:-translate-y-0.5 motion-reduce:transition-none sm:p-6"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-1 bg-grad-brand"
                    />
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-navy">{c.name}</h2>
                        <p className="text-xs text-muted">
                          {c.code} · {formatDate(c.startsAt)} to {formatDate(c.endsAt)}
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <StatusBadge status={c.status} />
                        {c.myParticipation && <StatusBadge status={c.myParticipation.status} />}
                      </div>
                    </div>
                    {c.description && <p className="text-sm text-ink">{c.description}</p>}
                    {c.promoTerms && (
                      <div className="rounded-xl bg-surface-blue p-3 text-sm">
                        <p className="font-semibold text-navy">Promotion terms</p>
                        <p className="whitespace-pre-line text-ink">{c.promoTerms}</p>
                      </div>
                    )}
                    {c.requiresContentApproval && (
                      <p className="text-sm text-warning">
                        Content approval is required before you can generate links for this
                        campaign.
                      </p>
                    )}
                    {c.landingPages.length > 0 && (
                      <div>
                        <p className="text-xs font-semibold uppercase text-muted">Landing pages</p>
                        <ul className="mt-1 list-disc pl-5 text-sm">
                          {c.landingPages.map((l) => (
                            <li key={l.id}>
                              {l.label} <code className="text-xs text-muted">{l.path}</code>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {c.creatives.length > 0 && (
                      <div>
                        <p className="text-xs font-semibold uppercase text-muted">
                          Approved creatives
                        </p>
                        <ul className="mt-1 space-y-1 text-sm">
                          {c.creatives.map((cr, i) => (
                            <li key={i}>
                              {cr.kind.toLowerCase()}: {cr.title}
                              {/^https:\/\//i.test(cr.ref) ? (
                                <>
                                  {' '}
                                  <a
                                    className="inline-flex items-center gap-0.5 text-brand hover:underline"
                                    href={cr.ref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    open
                                    <ExternalLink className="size-3" aria-hidden />
                                  </a>
                                </>
                              ) : (
                                <span className="text-muted"> ({cr.ref})</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="mt-auto flex flex-wrap items-center gap-3 pt-2">
                      {a.kind !== 'none' ? (
                        <Button onClick={() => setTarget({ c, accept: a.kind === 'accept' })}>
                          {a.label}
                        </Button>
                      ) : (
                        <Button variant="outline" disabled>
                          {a.label}
                        </Button>
                      )}
                      {a.note && <span className="text-xs text-muted">{a.note}</span>}
                      {c.myParticipation?.status === 'APPROVED' && (
                        <Button asChild variant="link">
                          <Link to="/portal/links">Create links</Link>
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          ))}
      </QueryView>
      <ApplyModal
        campaign={target?.c ?? null}
        accept={!!target?.accept}
        onClose={() => setTarget(null)}
      />
    </>
  );
}
