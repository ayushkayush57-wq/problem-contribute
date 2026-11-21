import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Eye } from 'lucide-react';
import { DataTable, FilterSelect, PageHeader, Pagination } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Card, SelectField, TextAreaField } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate, titleCase } from '@/lib/formatting';
import { FilterRow, QueryBoundary, Section } from '@/features/admin-crm/shared';
import {
  adminAssign,
  adminDetail,
  adminEscalate,
  adminKey,
  adminNote,
  adminReveal,
  adminStatus,
  adminSummary,
  type AdminComplaintRow,
} from '../api';
import { ComplaintStatusBadge, STATUS_LABEL } from '../shared';

const CATEGORIES = [
  'MIS_SELLING',
  'CHARGES',
  'SERVICE',
  'DELAY',
  'DATA_PRIVACY',
  'HARASSMENT',
  'CLAIM',
  'OTHER',
];
const SEVERITY = ['', 'Low', 'Medium', 'High'];

const SlaFlag = ({ r }: { r: { slaBreached: boolean; status: string } }) =>
  r.slaBreached && !['RESOLVED', 'REJECTED', 'CLOSED'].includes(r.status) ? (
    <Badge tone="danger">SLA breached</Badge>
  ) : null;

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: adminKey.one(id), queryFn: () => adminDetail(id) });
  const [phone, setPhone] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [visible, setVisible] = useState(false);
  const [to, setTo] = useState('');
  const [resolution, setResolution] = useState('');
  const [reason, setReason] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: adminKey.list });
  };
  const ok = (m: string, after?: () => void) => ({
    onSuccess: () => {
      toast.success(m);
      after?.();
      refresh();
    },
  });
  const assign = useMutation({ mutationFn: () => adminAssign(id), ...ok('Assigned to you') });
  const addNote = useMutation({
    mutationFn: () => adminNote(id, note.trim(), visible),
    ...ok(visible ? 'Reply sent to the customer' : 'Internal note saved', () => setNote('')),
  });
  const status = useMutation({
    mutationFn: () => adminStatus(id, to, resolution.trim() || undefined),
    ...ok('Status updated', () => {
      setTo('');
      setResolution('');
    }),
  });
  const esc = useMutation({
    mutationFn: () => adminEscalate(id, reason.trim()),
    ...ok('Escalated to the grievance officer', () => setReason('')),
  });
  const reveal = useMutation({
    mutationFn: () => adminReveal(id),
    onSuccess: (r) => setPhone(r.phone),
  });
  const outcome = to === 'RESOLVED' || to === 'REJECTED';
  return (
    <QueryBoundary q={q} rows={4}>
      {(c) => {
        const open = !['RESOLVED', 'REJECTED', 'CLOSED'].includes(c.status);
        return (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted">Status</dt>
                <dd>
                  <ComplaintStatusBadge status={c.status} /> <SlaFlag r={c} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Due</dt>
                <dd>{formatDate(c.slaDueAt, true)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Category</dt>
                <dd>{c.categoryLabel}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Severity</dt>
                <dd>{SEVERITY[c.severity] ?? c.severity}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Provider</dt>
                <dd>
                  {c.lender ?? '-'}
                  {c.product ? ` · ${c.product.name}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Reference</dt>
                <dd className="font-mono text-xs">{c.id}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-muted">Complainant</dt>
                <dd>
                  {c.anonymous ? (
                    c.hasContact ? (
                      <span className="flex items-center gap-2 font-mono">
                        {phone ?? 'Phone on file (hidden)'}
                        {!phone && (
                          <Can perm="complaints:manage">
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
                      </span>
                    ) : (
                      'Anonymous'
                    )
                  ) : (
                    'Signed-in customer'
                  )}
                </dd>
              </div>
            </dl>
            <Section title="Complaint">
              <p className="font-medium">{c.subject}</p>
              <p className="mt-1 whitespace-pre-line text-sm">{c.body}</p>
            </Section>
            {c.resolution && (
              <Section title="Resolution">
                <p className="whitespace-pre-line text-sm">{c.resolution}</p>
              </Section>
            )}
            <Can perm="complaints:manage">
              <Section title="Work this complaint">
                <div className="space-y-4">
                  {c.assignedUserId == null && open && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={assign.isPending}
                      onClick={() => assign.mutate()}
                    >
                      Assign to me
                    </Button>
                  )}
                  {c.allowedTransitions.length > 0 && (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (to && (!outcome || resolution.trim().length >= 10)) status.mutate();
                      }}
                    >
                      <SelectField
                        label="Move to"
                        value={to}
                        onChange={(e) => setTo(e.target.value)}
                        placeholder="Choose a status"
                        options={c.allowedTransitions.map((s) => ({
                          value: s,
                          label: STATUS_LABEL[s] ?? titleCase(s),
                        }))}
                      />
                      {outcome && (
                        <TextAreaField
                          label="Resolution text (shown to the customer)"
                          required
                          minLength={10}
                          maxLength={4000}
                          value={resolution}
                          onChange={(e) => setResolution(e.target.value)}
                        />
                      )}
                      <Button
                        type="submit"
                        size="sm"
                        loading={status.isPending}
                        disabled={!to || (outcome && resolution.trim().length < 10)}
                      >
                        Update status
                      </Button>
                    </form>
                  )}
                  {open && (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (note.trim().length >= 2) addNote.mutate();
                      }}
                    >
                      <TextAreaField
                        label="Note or reply"
                        maxLength={2000}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={visible}
                          onChange={(e) => setVisible(e.target.checked)}
                        />
                        Visible to the customer
                      </label>
                      <Button
                        type="submit"
                        size="sm"
                        variant="outline"
                        loading={addNote.isPending}
                        disabled={note.trim().length < 2}
                      >
                        {visible ? 'Send reply' : 'Save internal note'}
                      </Button>
                    </form>
                  )}
                  {open && c.status !== 'ESCALATED' && (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (reason.trim().length >= 5) esc.mutate();
                      }}
                    >
                      <TextAreaField
                        label="Escalate to the grievance officer"
                        maxLength={1000}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        hint="The customer is told it has been escalated."
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="danger"
                        loading={esc.isPending}
                        disabled={reason.trim().length < 5}
                      >
                        Escalate
                      </Button>
                    </form>
                  )}
                </div>
              </Section>
            </Can>
            <Section title="History">
              <ol className="space-y-2 text-sm">
                {c.timeline.map((t) => (
                  <li key={t.id}>
                    <span className="font-medium">
                      {titleCase(t.type)}
                      {t.toStatus ? ` → ${STATUS_LABEL[t.toStatus] ?? t.toStatus}` : ''}
                    </span>{' '}
                    <span className="text-xs text-muted">
                      {formatDate(t.at, true)} · {titleCase(t.actor)}
                      {t.customerVisible ? '' : ' · internal'}
                    </span>
                    {t.note && <p className="whitespace-pre-line text-xs">{t.note}</p>}
                  </li>
                ))}
              </ol>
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

export default function ComplaintsAdmin() {
  const { values, set, page } = useUrlFilters({
    status: '',
    category: '',
    assigned: '',
    breached: '',
  });
  const q = usePagedQuery<AdminComplaintRow>(adminKey.list, '/admin/complaints', {
    status: values.status || undefined,
    category: values.category || undefined,
    assigned: values.assigned || undefined,
    breached: values.breached || undefined,
    page,
    pageSize: 25,
  });
  const sum = useQuery({ queryKey: adminKey.summary, queryFn: adminSummary });
  const [sel, setSel] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Complaints"
        description="Open complaints, oldest due date first. Complainant details stay hidden until revealed (audited). Every action is recorded."
      />
      {sum.data && (
        <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Open', sum.data.open],
            ['Unassigned', sum.data.unassigned],
            ['Past due date', sum.data.breached],
            ['Escalated', sum.data.escalated],
          ].map(([l, v]) => (
            <Card key={String(l)} className="p-3">
              <dt className="text-xs text-muted">{l}</dt>
              <dd className="font-display text-xl font-extrabold text-ink">{v}</dd>
            </Card>
          ))}
        </dl>
      )}
      <FilterRow>
        <FilterSelect
          label="Status"
          all="Open"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))}
        />
        <FilterSelect
          label="Category"
          value={values.category}
          onChange={(v) => set({ category: v })}
          options={CATEGORIES.map((c) => ({ value: c, label: titleCase(c) }))}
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
        <FilterSelect
          label="SLA"
          value={values.breached}
          onChange={(v) => set({ breached: v })}
          all="Any"
          options={[{ value: 'true', label: 'Past due date' }]}
        />
      </FilterRow>
      <DataTable
        caption="Complaints"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(r) => r.id}
        onRowClick={(r) => setSel(r.id)}
        columns={[
          { key: 'sla', header: 'SLA', cell: (r) => <SlaFlag r={r} /> },
          {
            key: 'id',
            header: 'Reference',
            cell: (r) => <span className="font-mono text-xs">{r.id}</span>,
          },
          {
            key: 'sub',
            header: 'Subject',
            className: 'max-w-xs',
            cell: (r) => (
              <span>
                {r.subject}
                <span className="block text-xs text-muted">
                  {r.categoryLabel}
                  {r.lender ? ` · ${r.lender}` : ''}
                </span>
              </span>
            ),
          },
          { key: 'sev', header: 'Severity', cell: (r) => SEVERITY[r.severity] ?? r.severity },
          { key: 'st', header: 'Status', cell: (r) => <ComplaintStatusBadge status={r.status} /> },
          { key: 'due', header: 'Due', cell: (r) => formatDate(r.slaDueAt, true) },
          {
            key: 'as',
            header: 'Agent',
            cell: (r) => (r.assignedUserId ? 'Assigned' : 'Unassigned'),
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
                Open<span className="sr-only"> complaint {r.id}</span>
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
      <Modal open={!!sel} onOpenChange={(o) => !o && setSel(null)} side title="Complaint">
        {sel && <Detail id={sel} onClose={() => setSel(null)} />}
      </Modal>
    </>
  );
}
