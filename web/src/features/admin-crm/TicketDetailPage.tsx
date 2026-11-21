import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { DetailGrid, Field, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge, SelectField, TextAreaField } from '@/components/ui/primitives';
import { Can } from '@/lib/auth/guards';
import { formatDate, titleCase } from '@/lib/formatting';
import { getTicket, keys, ticketAction } from './api';
import { QueryBoundary, Section, ShortId, StaffPicker, isUuid } from './shared';
import { TICKET_STATUSES } from './types';

export default function TicketDetailPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.ticket(id), queryFn: () => getTicket(id) });
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [resolve, setResolve] = useState(false);
  const [assignee, setAssignee] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.ticket(id) });
    void qc.invalidateQueries({ queryKey: keys.tickets });
  };
  const reply = useMutation({
    mutationFn: () =>
      ticketAction(id, 'messages', {
        body: body.trim(),
        internal,
        resolve: resolve && !internal ? true : undefined,
      }),
    onSuccess: () => {
      toast.success(internal ? 'Internal note added' : 'Reply sent');
      setBody('');
      setResolve(false);
      refresh();
    },
  });
  const assign = useMutation({
    mutationFn: () => ticketAction(id, 'assign', { userId: assignee }),
    onSuccess: () => {
      toast.success('Ticket assigned');
      setAssignee('');
      refresh();
    },
  });
  const status = useMutation({
    mutationFn: (s: string) => ticketAction(id, 'status', { status: s }),
    onSuccess: () => {
      toast.success('Status updated');
      refresh();
    },
  });
  return (
    <QueryBoundary q={q} rows={5}>
      {(t) => (
        <div className="space-y-5">
          <PageHeader
            title={t.subject}
            breadcrumbs={[{ label: 'Tickets', to: '/admin/tickets' }, { label: t.publicId }]}
            actions={<StatusBadge status={t.status} />}
          />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <Section title="Conversation">
                <ul className="space-y-3">
                  {t.messages.map((m) => (
                    <li
                      key={m.id}
                      className={`rounded-xl p-3 text-sm ${m.internal ? 'border border-dashed border-warning bg-[color-mix(in_srgb,var(--brand-gold)_14%,var(--surface))]' : m.authorType === 'AGENT' ? 'bg-surface-blue' : 'border border-line'}`}
                    >
                      <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <strong className="text-ink">{titleCase(m.authorType)}</strong>
                        {m.internal && <Badge tone="warning">Internal note</Badge>}
                        <ShortId id={m.authorUserId} />
                        {formatDate(m.createdAt, true)}
                      </p>
                      <p className="whitespace-pre-wrap">{m.body}</p>
                    </li>
                  ))}
                </ul>
              </Section>
              <Can perm="support:reply">
                {t.status === 'CLOSED' ? (
                  <p className="text-sm text-muted">This ticket is closed; replies are disabled.</p>
                ) : (
                  <Section title="Reply">
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (body.trim()) reply.mutate();
                      }}
                    >
                      <TextAreaField
                        label="Message"
                        maxLength={5000}
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                      />
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={internal}
                          onChange={(e) => setInternal(e.target.checked)}
                        />
                        Internal note (not visible to the requester)
                      </label>
                      {!internal && (
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={resolve}
                            onChange={(e) => setResolve(e.target.checked)}
                          />
                          Mark as resolved with this reply
                        </label>
                      )}
                      <Button type="submit" loading={reply.isPending} disabled={!body.trim()}>
                        {internal ? 'Add note' : 'Send reply'}
                      </Button>
                    </form>
                  </Section>
                )}
              </Can>
            </div>
            <div className="space-y-5">
              <Section title="Details">
                <DetailGrid>
                  <Field label="Category">{titleCase(t.category)}</Field>
                  <Field label="Priority">{t.priority}</Field>
                  <Field label="Requester">
                    {titleCase(t.requesterType)} <ShortId id={t.requesterUserId} />
                  </Field>
                  <Field label="Assignee">
                    <ShortId id={t.assignedTo} />
                  </Field>
                  <Field label="Related ref">{t.relatedRef}</Field>
                  <Field label="SLA due">{formatDate(t.slaDueAt, true)}</Field>
                  <Field label="First response">{formatDate(t.firstResponseAt, true)}</Field>
                </DetailGrid>
              </Section>
              <Can perm="support:reply">
                <Section title="Status">
                  <SelectField
                    label="Set status"
                    value={t.status}
                    onChange={(e) => status.mutate(e.target.value)}
                    disabled={status.isPending}
                    options={TICKET_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))}
                  />
                </Section>
              </Can>
              <Can perm="support:assign">
                <Section title="Assign">
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (isUuid(assignee)) assign.mutate();
                    }}
                  >
                    <StaffPicker value={assignee} onChange={setAssignee} label="Assign to" />
                    <Button
                      size="sm"
                      type="submit"
                      loading={assign.isPending}
                      disabled={!isUuid(assignee)}
                    >
                      Assign
                    </Button>
                  </form>
                </Section>
              </Can>
            </div>
          </div>
        </div>
      )}
    </QueryBoundary>
  );
}
