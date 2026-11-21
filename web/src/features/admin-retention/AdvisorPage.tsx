import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Eye } from 'lucide-react';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Card, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  getQueue,
  getWorkspace,
  logCall,
  revealLead,
  rk,
  setActionStatus,
} from '@/features/retention/api';
import type { CallOutcome, Sla, WorkItem } from '@/features/retention/types';
import { useQuery as useQ } from '@tanstack/react-query';

const SLA_TONE = {
  BREACHED: 'danger',
  DUE_SOON: 'warning',
  ON_TRACK: 'success',
  NONE: 'neutral',
} as const;
const SLA_LABEL: Record<Sla, string> = {
  BREACHED: 'SLA breached',
  DUE_SOON: 'Due soon',
  ON_TRACK: 'On track',
  NONE: 'No deadline',
};
const KIND_LABEL = {
  NEW_LEAD: 'New lead',
  CALLBACK: 'Callback',
  NEXT_ACTION: 'Next action',
} as const;
const OUTCOMES: { id: CallOutcome; label: string; hint: string }[] = [
  { id: 'CONNECTED_INTERESTED', label: 'Interested', hint: 'Lead moves to Interested' },
  { id: 'CALL_BACK_LATER', label: 'Call back later', hint: 'Follow-up required' },
  { id: 'NO_ANSWER', label: 'No answer', hint: 'Contact attempted' },
  { id: 'DOCS_PENDING', label: 'Documents pending', hint: 'Follow-up required' },
  { id: 'CONNECTED_NOT_INTERESTED', label: 'Not interested', hint: 'Lead marked lost' },
  { id: 'WRONG_NUMBER', label: 'Wrong number', hint: 'Lead marked invalid' },
  { id: 'CONVERTED', label: 'Converted', hint: 'Note only; the partner confirms the status' },
  {
    id: 'DO_NOT_CONTACT',
    label: 'Do not contact',
    hint: 'Lead lost; marketing consent switched off',
  },
];

export const SlaBadge = ({ sla }: { sla: Sla }) => (
  <Badge tone={SLA_TONE[sla]}>{SLA_LABEL[sla]}</Badge>
);

function Workspace({
  leadId,
  callbackId,
  onClose,
}: {
  leadId: string;
  callbackId: string | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const q = useQ({ queryKey: rk.workspace(leadId), queryFn: () => getWorkspace(leadId) });
  const [body, setBody] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextAt, setNextAt] = useState('');
  const [cb, setCb] = useState(callbackId ?? '');
  const [phone, setPhone] = useState<string | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: rk.queue });
    void qc.invalidateQueries({ queryKey: rk.workspace(leadId) });
  };
  const reveal = useMutation({
    mutationFn: () => revealLead(leadId),
    onSuccess: (r) => setPhone(r.phone),
  });
  const call = useMutation({
    mutationFn: (outcome: CallOutcome) =>
      logCall(leadId, {
        outcome,
        body: body.trim() || undefined,
        nextAction: nextAction.trim() || undefined,
        nextActionAt: nextAt ? new Date(nextAt).toISOString() : undefined,
        callbackId: cb || undefined,
      }),
    onSuccess: (r) => {
      toast.success(
        `Call logged${r.statusChanged ? `, lead now ${titleCase(r.status)}` : ''}${r.callback === 'CLOSED' ? ', callback closed' : ''}`,
      );
      if (r.redacted) toast.warning('Sensitive-looking numbers were removed from your note');
      setBody('');
      setNextAction('');
      setNextAt('');
      refresh();
    },
  });
  const done = useMutation({
    mutationFn: (id: string) => setActionStatus(id, 'DONE'),
    onSuccess: () => {
      toast.success('Action completed');
      refresh();
    },
  });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data)
    return (
      <p role="status" className="text-sm text-muted">
        Loading lead…
      </p>
    );
  const w = q.data;
  const l = w.lead;
  const openCallbacks = w.callbacks.filter((c) => c.open);
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted">Lead</dt>
          <dd className="font-medium">
            {l.name} · {l.publicId}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Status</dt>
          <dd>
            <StatusBadge status={l.status} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Product</dt>
          <dd>
            {l.product ?? '—'} {l.city ? `· ${l.city}` : ''}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">First-contact SLA</dt>
          <dd>
            {l.firstContactAt ? (
              `Contacted ${formatDate(l.firstContactAt, true)}`
            ) : (
              <>
                <SlaBadge sla={l.sla} />{' '}
                {l.slaDueAt && (
                  <span className="text-xs text-muted">due {formatDate(l.slaDueAt, true)}</span>
                )}
              </>
            )}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-xs text-muted">Phone</dt>
          <dd className="flex items-center gap-2 font-mono">
            {phone ?? l.phone}
            {!phone && w.canRevealContact && (
              <Button
                size="sm"
                variant="outline"
                loading={reveal.isPending}
                onClick={() => reveal.mutate()}
              >
                <Eye className="size-4" aria-hidden />
                Reveal (audited)
              </Button>
            )}
          </dd>
        </div>
        {w.openRiskSignals ? (
          <div className="col-span-2">
            <Badge tone="warning">
              {w.openRiskSignals} open risk signal{w.openRiskSignals === 1 ? '' : 's'}: see Fraud
              review
            </Badge>
          </div>
        ) : null}
      </dl>

      <Card className="p-4">
        <h3 className="font-bold text-ink">Log this call</h3>
        <p className="text-xs text-muted">
          Choosing an outcome saves the note and applies its disposition in one click. Never type
          OTPs, PAN, Aadhaar or card numbers: they are removed automatically.
        </p>
        <div className="mt-3 space-y-3">
          <TextAreaField
            label="Call note"
            maxLength={2000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label="Next action (optional)"
              maxLength={200}
              value={nextAction}
              onChange={(e) => setNextAction(e.target.value)}
            />
            <TextField
              label="Due (needs a next action)"
              type="datetime-local"
              value={nextAt}
              onChange={(e) => setNextAt(e.target.value)}
            />
          </div>
          {openCallbacks.length > 0 && (
            <SelectField
              label="Link to callback request"
              value={cb}
              onChange={(e) => setCb(e.target.value)}
              placeholder="None"
              options={openCallbacks.map((c) => ({
                value: c.id,
                label: `${c.id} · ${titleCase(c.topic ?? 'Callback')}`,
              }))}
            />
          )}
          <div role="group" aria-label="Call outcome" className="grid grid-cols-2 gap-2">
            {OUTCOMES.filter((o) => w.dispositions.includes(o.id)).map((o) => (
              <Button
                key={o.id}
                variant={o.id === 'CONNECTED_INTERESTED' ? 'primary' : 'outline'}
                size="sm"
                className="h-auto flex-col items-start py-2 text-left"
                disabled={call.isPending || (!!nextAt && !nextAction.trim())}
                loading={call.isPending && call.variables === o.id}
                onClick={() => call.mutate(o.id)}
              >
                <span>{o.label}</span>
                <span className="text-[11px] font-normal opacity-80">
                  {w.canChangeStatus ? o.hint : 'Note only (no status permission)'}
                </span>
              </Button>
            ))}
          </div>
        </div>
      </Card>

      {w.nextActions.length > 0 && (
        <section aria-label="Open next actions">
          <h3 className="font-bold text-ink">Next actions</h3>
          <ul className="mt-2 space-y-2">
            {w.nextActions.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {n.action}{' '}
                  <span className="text-xs text-muted">due {formatDate(n.dueAt, true)}</span>{' '}
                  <SlaBadge sla={n.sla} />
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  loading={done.isPending && done.variables === n.id}
                  onClick={() => done.mutate(n.id)}
                >
                  Done<span className="sr-only">: {n.action}</span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Lead timeline">
        <h3 className="font-bold text-ink">Timeline</h3>
        <ol className="mt-2 space-y-2 border-l border-line pl-4 text-sm">
          {w.timeline.map((t, i) => (
            <li key={i}>
              <p className="font-medium">{t.title}</p>
              {t.detail && <p className="whitespace-pre-line text-muted">{t.detail}</p>}
              <p className="text-xs text-muted">
                {formatDate(t.at, true)}
                {t.by ? ` · ${t.by}` : ''}
              </p>
            </li>
          ))}
        </ol>
      </section>
      <div className="flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

export default function AdvisorPage() {
  const { can } = useAuth();
  const { values, set, page } = useUrlFilters({ kind: 'ALL', scope: 'mine' });
  const q = useQuery({
    queryKey: [...rk.queue, values.kind, values.scope, page],
    queryFn: () => getQueue({ kind: values.kind, scope: values.scope, page }),
    refetchInterval: 60_000,
  });
  const [sel, setSel] = useState<WorkItem | null>(null);
  const c = q.data?.meta.counts;
  return (
    <>
      <PageHeader
        title="Advisor workbench"
        description="New leads, callbacks and follow-ups due, most urgent first. Phone numbers stay masked until you reveal one (audited)."
      />
      {c && (
        <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Queue summary">
          {(
            [
              ['SLA breached', c.breached],
              ['Due soon', c.dueSoon],
              ['New leads', c.newLeads],
              ['Callbacks', c.callbacks],
            ] as const
          ).map(([k, v]) => (
            <Card key={k} className="p-3">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="text-2xl font-extrabold text-ink">{v}</dd>
            </Card>
          ))}
        </dl>
      )}
      <div className="mb-3 flex flex-wrap gap-3">
        <FilterSelect
          label="Show"
          all="Everything"
          value={values.kind === 'ALL' ? '' : values.kind}
          onChange={(v) => set({ kind: v || 'ALL' })}
          options={[
            { value: 'NEW_LEAD', label: 'New leads' },
            { value: 'CALLBACK', label: 'Callbacks' },
            { value: 'NEXT_ACTION', label: 'Next actions' },
          ]}
        />
        {can('leads:view_all') && (
          <FilterSelect
            label="Scope"
            all="Mine and unassigned"
            value={values.scope === 'mine' ? '' : values.scope}
            onChange={(v) => set({ scope: v || 'mine' })}
            options={[{ value: 'all', label: 'Everyone' }]}
          />
        )}
      </div>
      <DataTable
        caption="Work queue"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(r) => r.key}
        onRowClick={(r) => r.leadId && setSel(r)}
        empty={
          <p className="p-6 text-center text-sm text-muted">
            Nothing waiting. New leads, callbacks and due follow-ups appear here.
          </p>
        }
        columns={[
          {
            key: 'sla',
            header: 'SLA',
            cell: (r) => (
              <>
                <SlaBadge sla={r.sla} />
                {r.overdueMinutes ? (
                  <span className="block text-[11px] text-muted">
                    {r.overdueMinutes >= 120
                      ? `${Math.round(r.overdueMinutes / 60)}h late`
                      : `${r.overdueMinutes}m late`}
                  </span>
                ) : null}
              </>
            ),
          },
          { key: 'k', header: 'Type', cell: (r) => KIND_LABEL[r.kind] },
          {
            key: 't',
            header: 'Work',
            cell: (r) => (
              <>
                <span className="font-medium">{r.title}</span>
                {r.subtitle && <span className="block text-xs text-muted">{r.subtitle}</span>}
              </>
            ),
          },
          {
            key: 'p',
            header: 'Phone',
            cell: (r) => <span className="font-mono text-xs">{r.phone}</span>,
          },
          { key: 'd', header: 'Due', cell: (r) => (r.dueAt ? formatDate(r.dueAt, true) : '—') },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'o',
            header: '',
            cell: (r) =>
              r.leadId ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSel(r);
                  }}
                >
                  Work<span className="sr-only"> {r.title}</span>
                </Button>
              ) : (
                <a
                  className="text-xs underline"
                  href="/admin/callbacks"
                  onClick={(e) => e.stopPropagation()}
                >
                  Open callback queue
                </a>
              ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.meta.page}
          pageSize={q.data.meta.pageSize}
          total={q.data.meta.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}
      {q.data && (
        <p className="mt-2 text-xs text-muted">
          Each source shows at most {q.data.meta.capped.perSource} items; work the top of the list
          first.
        </p>
      )}
      <Modal
        side
        open={!!sel}
        onOpenChange={(o) => !o && setSel(null)}
        title={sel ? sel.title : 'Lead'}
      >
        {sel?.leadId && (
          <Workspace leadId={sel.leadId} callbackId={sel.callbackId} onClose={() => setSel(null)} />
        )}
      </Modal>
    </>
  );
}
