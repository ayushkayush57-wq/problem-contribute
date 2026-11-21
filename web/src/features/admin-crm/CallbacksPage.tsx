import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Eye, PhoneCall } from 'lucide-react';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, SelectField, TextAreaField } from '@/components/ui/primitives';
import { get, post } from '@/lib/api/client';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate, titleCase } from '@/lib/formatting';
import { FilterRow, QueryBoundary, Section } from './shared';

export interface CallbackRow {
  id: string;
  status: string;
  topic: string | null;
  language: string | null;
  phone: string;
  windowStart: string | null;
  windowEnd: string | null;
  attempts: number;
  assignedUserId: string | null;
  assignedTo: string | null;
  notes: string | null;
  isCustomer: boolean;
  slaDueAt: string;
  slaState: 'CLOSED' | 'BREACHED' | 'DUE_SOON' | 'ON_TRACK';
  createdAt: string;
}
interface CallbackDetail extends CallbackRow {
  history: { action: string; at: string; actorId: string | null; detail: unknown }[];
}

const k = {
  list: ['crm', 'callbacks'] as const,
  one: (id: string) => ['crm', 'callbacks', id] as const,
};
const SLA_TONE = {
  BREACHED: 'danger',
  DUE_SOON: 'warning',
  ON_TRACK: 'success',
  CLOSED: 'neutral',
} as const;
const SLA_LABEL = {
  BREACHED: 'SLA breached',
  DUE_SOON: 'Due soon',
  ON_TRACK: 'On track',
  CLOSED: 'Closed',
} as const;
const OUTCOMES = ['NO_ANSWER', 'BUSY', 'SWITCHED_OFF', 'WRONG_NUMBER', 'CALL_BACK_LATER', 'SPOKE'];

export function SlaBadge({ state }: { state: CallbackRow['slaState'] }) {
  return <Badge tone={SLA_TONE[state]}>{SLA_LABEL[state]}</Badge>;
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: k.one(id),
    queryFn: () => get<CallbackDetail>(`/admin/callbacks/${id}`),
  });
  const [phone, setPhone] = useState<string | null>(null);
  const [outcome, setOutcome] = useState('NO_ANSWER');
  const [note, setNote] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: k.list });
  };
  const run = <T,>(fn: () => Promise<T>, msg: string) => ({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(msg);
      setNote('');
      refresh();
    },
  });
  const assign = useMutation(
    run(() => post(`/admin/callbacks/${id}/assign`, {}), 'Assigned to you'),
  );
  const attempt = useMutation(
    run(
      () => post(`/admin/callbacks/${id}/attempts`, { outcome, note: note.trim() || undefined }),
      'Attempt logged',
    ),
  );
  const dispose = useMutation({
    mutationFn: (d: 'DONE' | 'CANCELLED') =>
      post(`/admin/callbacks/${id}/disposition`, {
        disposition: d,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Callback closed');
      setNote('');
      refresh();
      void qc.invalidateQueries({ queryKey: k.one(id) });
    },
  });
  const reveal = useMutation({
    mutationFn: () => post<{ phone: string }>(`/admin/callbacks/${id}/reveal-phone`),
    onSuccess: (r) => setPhone(r.phone),
  });
  return (
    <QueryBoundary q={q} rows={4}>
      {(c) => {
        const open = c.status !== 'DONE' && c.status !== 'CANCELLED';
        return (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted">Status</dt>
                <dd>
                  <StatusBadge status={c.status} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">SLA</dt>
                <dd>
                  <SlaBadge state={c.slaState} />{' '}
                  <span className="text-xs text-muted">due {formatDate(c.slaDueAt, true)}</span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Topic</dt>
                <dd>{titleCase(c.topic ?? '-')}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Language</dt>
                <dd>{c.language ?? '-'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Window</dt>
                <dd>
                  {c.windowStart
                    ? `${formatDate(c.windowStart, true)} to ${formatDate(c.windowEnd ?? c.windowStart, true)}`
                    : 'As soon as possible'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Attempts</dt>
                <dd>{c.attempts}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-muted">Phone</dt>
                <dd className="flex items-center gap-2 font-mono">
                  {phone ?? c.phone}
                  {!phone && (
                    <Can perm="callbacks:work">
                      <Button
                        size="sm"
                        variant="outline"
                        loading={reveal.isPending}
                        onClick={() => reveal.mutate()}
                      >
                        <Eye className="size-4" aria-hidden />
                        Reveal (audited)
                      </Button>
                    </Can>
                  )}
                </dd>
              </div>
            </dl>
            {c.notes && (
              <p className="whitespace-pre-line rounded-lg bg-surface-blue p-3 text-xs">
                {c.notes}
              </p>
            )}
            {open && (
              <Section title="Work this callback">
                <div className="space-y-3">
                  {!c.assignedUserId && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={assign.isPending}
                      onClick={() => assign.mutate()}
                    >
                      Assign to me
                    </Button>
                  )}
                  <SelectField
                    label="Attempt outcome"
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value)}
                    options={OUTCOMES.map((o) => ({ value: o, label: titleCase(o) }))}
                  />
                  <TextAreaField
                    label="Note (optional)"
                    maxLength={300}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" loading={attempt.isPending} onClick={() => attempt.mutate()}>
                      <PhoneCall className="size-4" aria-hidden />
                      Log attempt
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={dispose.isPending && dispose.variables === 'DONE'}
                      onClick={() => dispose.mutate('DONE')}
                    >
                      Mark done
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={dispose.isPending && dispose.variables === 'CANCELLED'}
                      onClick={() => dispose.mutate('CANCELLED')}
                    >
                      Close without contact
                    </Button>
                  </div>
                </div>
              </Section>
            )}
            <Section title="History">
              {c.history.length ? (
                <ol className="space-y-2 text-sm">
                  {c.history.map((h, i) => (
                    <li key={i}>
                      <span className="font-medium">
                        {titleCase(h.action.replace('callback.', ''))}
                      </span>{' '}
                      <span className="text-xs text-muted">{formatDate(h.at, true)}</span>
                      {h.detail && typeof h.detail === 'object' && 'outcome' in h.detail ? (
                        <span className="text-xs text-muted">
                          {' '}
                          · {titleCase(String((h.detail as { outcome: string }).outcome))}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted">No activity yet.</p>
              )}
            </Section>
            <div className="flex justify-end">
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        );
      }}
    </QueryBoundary>
  );
}

export default function CallbacksPage() {
  const { values, set, page } = useUrlFilters({ status: 'OPEN', assigned: '' });
  const q = usePagedQuery<CallbackRow>(k.list, '/admin/callbacks', {
    status: values.status,
    assigned: values.assigned || undefined,
    page,
    pageSize: 25,
  });
  const [sel, setSel] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Callback queue"
        description="Customers who asked to be called. Oldest deadlines first; phone numbers stay masked until revealed (audited)."
      />
      <FilterRow>
        <FilterSelect
          label="Status"
          all="Open"
          value={values.status === 'OPEN' ? '' : values.status}
          onChange={(v) => set({ status: v || 'OPEN' })}
          options={['QUEUED', 'SCHEDULED', 'ATTEMPTED', 'DONE', 'CANCELLED']}
        />
        <FilterSelect
          label="Assignment"
          value={values.assigned}
          onChange={(v) => set({ assigned: v })}
          options={[
            { value: 'me', label: 'Assigned to me' },
            { value: 'unassigned', label: 'Unassigned' },
          ]}
        />
      </FilterRow>
      <DataTable
        caption="Callback requests"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(r) => r.id}
        onRowClick={(r) => setSel(r.id)}
        columns={[
          { key: 'sla', header: 'SLA', cell: (r) => <SlaBadge state={r.slaState} /> },
          {
            key: 'ph',
            header: 'Phone',
            cell: (r) => <span className="font-mono text-xs">{r.phone}</span>,
          },
          { key: 'tp', header: 'Topic', cell: (r) => titleCase(r.topic ?? '-') },
          {
            key: 'w',
            header: 'Window',
            cell: (r) => (r.windowStart ? formatDate(r.windowStart, true) : 'ASAP'),
          },
          { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'at', header: 'Attempts', cell: (r) => r.attempts },
          {
            key: 'as',
            header: 'Agent',
            cell: (r) => r.assignedTo ?? (r.assignedUserId ? 'Assigned' : 'Unassigned'),
          },
          {
            key: 'o',
            header: '',
            cell: (r) => (
              <Button
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  setSel(r.id);
                }}
              >
                Open<span className="sr-only"> callback {r.phone}</span>
              </Button>
            ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}
      <Modal open={!!sel} onOpenChange={(o) => !o && setSel(null)} side title="Callback">
        {sel && <Detail id={sel} onClose={() => setSel(null)} />}
      </Modal>
    </>
  );
}
