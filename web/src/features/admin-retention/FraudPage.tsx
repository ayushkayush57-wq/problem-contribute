import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Card, TextAreaField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import { Can } from '@/lib/auth/guards';
import {
  getFraudSummary,
  getGroup,
  getGroups,
  getSignals,
  resolveGroup,
  reviewSignal,
  rk,
} from '@/features/retention/api';
import type { RiskSignal } from '@/features/retention/types';

const LEVEL_TONE = { HIGH: 'danger', MEDIUM: 'warning', LOW: 'neutral' } as const;
const KINDS = [
  'DUPLICATE_PHONE',
  'DUPLICATE_EMAIL',
  'DUPLICATE_DEVICE',
  'IP_VELOCITY',
  'PHONE_VELOCITY',
  'DISPOSABLE_EMAIL',
  'NAME_MISMATCH',
  'BOT_SUSPECTED',
  'OTHER',
];

/** Counts and thresholds only: the server never stores raw contact details in a signal. */
function detailText(d: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof d.count === 'number') parts.push(`${d.count} related`);
  if (typeof d.threshold === 'number') parts.push(`limit ${d.threshold}`);
  if (typeof d.windowDays === 'number') parts.push(`${d.windowDays}-day window`);
  if (typeof d.windowHours === 'number') parts.push(`${d.windowHours}-hour window`);
  if (typeof d.windowMinutes === 'number') parts.push(`${d.windowMinutes}-minute window`);
  if (d.listed === true) parts.push('listed throw-away domain');
  return parts.join(' · ') || '—';
}

function ReviewDialog({ s, onClose }: { s: RiskSignal; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: (decision: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE') =>
      reviewSignal(s.id, { decision, note: note.trim() || undefined }),
    onSuccess: () => {
      toast.success('Review saved');
      void qc.invalidateQueries({ queryKey: rk.signals });
      void qc.invalidateQueries({ queryKey: rk.summary });
      onClose();
    },
  });
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-xs text-muted">Signal</dt>
          <dd className="font-medium">{titleCase(s.kind)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Score</dt>
          <dd>
            <Badge tone={LEVEL_TONE[s.level]}>
              {titleCase(s.level)} · {s.score}/100
            </Badge>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Lead</dt>
          <dd>
            {s.lead.name} · {s.lead.publicId}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Phone</dt>
          <dd className="font-mono">{s.lead.phone}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-xs text-muted">Evidence</dt>
          <dd>{detailText(s.detail)}</dd>
        </div>
      </dl>
      <p className="rounded-lg bg-surface-blue p-3 text-xs text-muted">
        A signal is a prompt to look, not a verdict. Marking it does not reject the customer, change
        the lead or contact anyone.
      </p>
      <TextAreaField
        label="Note (optional)"
        maxLength={300}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="outline"
          loading={m.isPending && m.variables === 'FALSE_POSITIVE'}
          disabled={m.isPending}
          onClick={() => m.mutate('FALSE_POSITIVE')}
        >
          False positive
        </Button>
        <Button
          variant="danger"
          loading={m.isPending && m.variables === 'CONFIRMED_FRAUD'}
          disabled={m.isPending}
          onClick={() => m.mutate('CONFIRMED_FRAUD')}
        >
          Confirm as suspicious
        </Button>
      </div>
    </div>
  );
}

function GroupDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: rk.group(id), queryFn: () => getGroup(id) });
  const [primary, setPrimary] = useState('');
  const done = () => {
    void qc.invalidateQueries({ queryKey: rk.groups });
    void qc.invalidateQueries({ queryKey: rk.summary });
    onClose();
  };
  const resolve = useMutation({
    mutationFn: (status: 'CONFIRMED' | 'DISMISSED') =>
      resolveGroup(id, {
        status,
        primaryLeadId: status === 'CONFIRMED' ? primary || undefined : undefined,
      }),
    onSuccess: () => {
      toast.success('Group resolved');
      done();
    },
  });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data)
    return (
      <p role="status" className="text-sm text-muted">
        Loading group…
      </p>
    );
  const g = q.data;
  return (
    <div className="space-y-4 text-sm">
      <p>
        Leads sharing the same <strong>{titleCase(g.keyKind)}</strong> fingerprint ({g.leadCount}).
        Compare them and, if they are the same person, choose which lead to keep as the primary.
        Others are linked to it; nothing is deleted or merged and no lead status changes.
      </p>
      <fieldset>
        <legend className="mb-1 font-semibold text-ink">Members</legend>
        <ul className="space-y-2">
          {g.members.map((m) => (
            <li key={m.id}>
              <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
                <label className="flex items-center gap-2">
                  {g.status === 'OPEN' && (
                    <input
                      type="radio"
                      name="primary"
                      value={m.id}
                      checked={primary === m.id}
                      onChange={() => setPrimary(m.id)}
                    />
                  )}
                  <span>
                    <span className="font-medium">{m.name}</span> · {m.publicId}
                    <span className="block text-xs text-muted">
                      {m.phone} · {m.product ?? 'No product'} · {m.source} ·{' '}
                      {formatDate(m.createdAt, true)}
                    </span>
                  </span>
                </label>
                <span className="flex items-center gap-2">
                  <StatusBadge status={m.status} />
                  {m.duplicateOfId && <Badge tone="info">Linked to a primary</Badge>}
                </span>
              </Card>
            </li>
          ))}
        </ul>
      </fieldset>
      {g.status === 'OPEN' ? (
        <Can perm="fraud:review">
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="outline"
              loading={resolve.isPending && resolve.variables === 'DISMISSED'}
              disabled={resolve.isPending}
              onClick={() => resolve.mutate('DISMISSED')}
            >
              Not duplicates
            </Button>
            <Button
              loading={resolve.isPending && resolve.variables === 'CONFIRMED'}
              disabled={resolve.isPending || !primary}
              onClick={() => resolve.mutate('CONFIRMED')}
            >
              Confirm duplicates, keep selected
            </Button>
          </div>
        </Can>
      ) : (
        <p className="text-muted">
          Resolved {g.reviewedAt ? formatDate(g.reviewedAt, true) : ''} as {titleCase(g.status)}.
        </p>
      )}
    </div>
  );
}

export default function FraudPage() {
  const { values, set, page } = useUrlFilters({
    view: 'signals',
    status: 'NEW',
    kind: '',
    minScore: '',
  });
  const view = values.view === 'groups' ? 'groups' : 'signals';
  const summary = useQuery({ queryKey: rk.summary, queryFn: getFraudSummary });
  const signals = useQuery({
    queryKey: [...rk.signals, values.status, values.kind, values.minScore, page],
    queryFn: () =>
      getSignals({ status: values.status, kind: values.kind, minScore: values.minScore, page }),
    enabled: view === 'signals',
  });
  const groups = useQuery({
    queryKey: [...rk.groups, values.status, page],
    queryFn: () => getGroups({ status: values.status === 'NEW' ? 'OPEN' : values.status, page }),
    enabled: view === 'groups',
  });
  const [review, setReview] = useState<RiskSignal | null>(null);
  const [grp, setGrp] = useState<string | null>(null);
  const s = summary.data;
  return (
    <>
      <PageHeader
        title="Fraud and duplicate review"
        description="Leads are scored on arrival against repeats of the same phone, e-mail and network. Signals are advice for a person to review; nothing is rejected automatically."
      />
      {s && (
        <>
          <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Fraud summary">
            {(
              [
                ['Open signals', s.openSignals],
                ['High risk open', s.highRiskOpen],
                ['Open duplicate groups', s.openGroups],
              ] as const
            ).map(([k, v]) => (
              <Card key={k} className="p-3">
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="text-2xl font-extrabold text-ink">{v}</dd>
              </Card>
            ))}
            <Card className="p-3">
              <dt className="text-xs text-muted">Partner sharing</dt>
              <dd className="font-semibold text-ink">
                {s.partnerSharingBlocked ? `Held at score ${s.blockMinScore}+` : 'Flag only'}
              </dd>
            </Card>
          </dl>
        </>
      )}
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="View">
        <Button
          size="sm"
          variant={view === 'signals' ? 'primary' : 'outline'}
          aria-pressed={view === 'signals'}
          onClick={() => set({ view: 'signals', status: 'NEW' })}
        >
          Risk signals
        </Button>
        <Button
          size="sm"
          variant={view === 'groups' ? 'primary' : 'outline'}
          aria-pressed={view === 'groups'}
          onClick={() => set({ view: 'groups', status: 'OPEN' })}
        >
          Duplicate groups
        </Button>
      </div>
      {view === 'signals' ? (
        <>
          <div className="mb-3 flex flex-wrap gap-3">
            <FilterSelect
              label="Review status"
              all="New"
              value={values.status === 'NEW' ? '' : values.status}
              onChange={(v) => set({ status: v || 'NEW' })}
              options={['CONFIRMED_FRAUD', 'FALSE_POSITIVE']}
            />
            <FilterSelect
              label="Kind"
              value={values.kind}
              onChange={(v) => set({ kind: v })}
              options={KINDS}
            />
            <FilterSelect
              label="Minimum score"
              all="Any"
              value={values.minScore}
              onChange={(v) => set({ minScore: v })}
              options={[
                { value: '40', label: '40+' },
                { value: '70', label: '70+ (high)' },
              ]}
            />
          </div>
          <DataTable
            caption="Risk signals"
            loading={signals.isLoading}
            error={signals.error}
            onRetry={() => void signals.refetch()}
            rows={signals.data?.items}
            rowKey={(r) => r.id}
            empty={
              <p className="p-6 text-center text-sm text-muted">
                No signals match. New leads that look like repeats will appear here.
              </p>
            }
            columns={[
              {
                key: 'sc',
                header: 'Score',
                cell: (r) => (
                  <Badge tone={LEVEL_TONE[r.level]}>
                    {titleCase(r.level)} · {r.score}
                  </Badge>
                ),
              },
              { key: 'k', header: 'Signal', cell: (r) => titleCase(r.kind) },
              {
                key: 'l',
                header: 'Lead',
                cell: (r) => (
                  <>
                    <span className="font-medium">{r.lead.name}</span>
                    <span className="block text-xs text-muted">
                      {r.lead.publicId} · {r.lead.phone}
                    </span>
                  </>
                ),
              },
              {
                key: 'd',
                header: 'Evidence',
                cell: (r) => <span className="text-xs">{detailText(r.detail)}</span>,
              },
              { key: 'at', header: 'Seen', cell: (r) => formatDate(r.createdAt, true) },
              { key: 'st', header: 'Review', cell: (r) => <StatusBadge status={r.reviewStatus} /> },
              {
                key: 'o',
                header: '',
                cell: (r) =>
                  r.reviewStatus === 'NEW' ? (
                    <Can perm="fraud:review">
                      <Button size="sm" variant="outline" onClick={() => setReview(r)}>
                        Review
                        <span className="sr-only">
                          {' '}
                          {titleCase(r.kind)} for {r.lead.publicId}
                        </span>
                      </Button>
                    </Can>
                  ) : null,
              },
            ]}
          />
          {signals.data && (
            <Pagination
              page={signals.data.page}
              pageSize={signals.data.pageSize}
              total={signals.data.total}
              onPage={(p) => set({ page: String(p) })}
            />
          )}
        </>
      ) : (
        <>
          <div className="mb-3">
            <FilterSelect
              label="Group status"
              all="Open"
              value={values.status === 'OPEN' ? '' : values.status}
              onChange={(v) => set({ status: v || 'OPEN' })}
              options={['CONFIRMED', 'DISMISSED']}
            />
          </div>
          <DataTable
            caption="Duplicate groups"
            loading={groups.isLoading}
            error={groups.error}
            onRetry={() => void groups.refetch()}
            rows={groups.data?.items}
            rowKey={(r) => r.id}
            onRowClick={(r) => setGrp(r.id)}
            empty={
              <p className="p-6 text-center text-sm text-muted">
                No duplicate groups in this state.
              </p>
            }
            columns={[
              { key: 'k', header: 'Matched on', cell: (r) => titleCase(r.keyKind) },
              { key: 'n', header: 'Leads', cell: (r) => r.leadCount },
              { key: 'f', header: 'First seen', cell: (r) => formatDate(r.firstSeenAt, true) },
              { key: 'l', header: 'Last seen', cell: (r) => formatDate(r.lastSeenAt, true) },
              { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'o',
                header: '',
                cell: (r) => (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      setGrp(r.id);
                    }}
                  >
                    Compare
                    <span className="sr-only">
                      {' '}
                      group of {r.leadCount} leads matched on {titleCase(r.keyKind)}
                    </span>
                  </Button>
                ),
              },
            ]}
          />
          {groups.data && (
            <Pagination
              page={groups.data.page}
              pageSize={groups.data.pageSize}
              total={groups.data.total}
              onPage={(p) => set({ page: String(p) })}
            />
          )}
        </>
      )}
      <Modal open={!!review} onOpenChange={(o) => !o && setReview(null)} title="Review risk signal">
        {review && <ReviewDialog s={review} onClose={() => setReview(null)} />}
      </Modal>
      <Modal side open={!!grp} onOpenChange={(o) => !o && setGrp(null)} title="Duplicate group">
        {grp && <GroupDialog id={grp} onClose={() => setGrp(null)} />}
      </Modal>
    </>
  );
}
