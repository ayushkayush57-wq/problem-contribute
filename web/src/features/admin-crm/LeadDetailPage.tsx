import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog, DetailGrid, Field, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Can } from '@/lib/auth/guards';
import { formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { getLead, getWorkflow, keys, leadAction, partnerOptions, revealContact } from './api';
import { SlaBadge } from './LeadsPage';
import { defaultLeadTransitions, leadTransitionOptions, type Transition } from './lib';
import { QueryBoundary, Section, ShortId, StaffPicker, isUuid } from './shared';
import type { LeadDetail } from './types';

function useLeadMutation<A>(
  id: string,
  fn: (a: A) => Promise<unknown>,
  ok: string,
  onDone?: () => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(ok);
      void qc.invalidateQueries({ queryKey: keys.lead(id) });
      void qc.invalidateQueries({ queryKey: keys.leads });
      void qc.invalidateQueries({ queryKey: keys.followups });
      onDone?.();
    },
  });
}

function StatusChange({ lead }: { lead: LeadDetail }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const wf = useQuery({
    queryKey: keys.workflow(lead.vertical),
    queryFn: () => getWorkflow(lead.vertical),
    enabled: can('leads:configure'),
    retry: false,
  });
  const table: Transition[] = wf.data ?? defaultLeadTransitions(lead.vertical);
  const opts = leadTransitionOptions(table, lead.status, {
    canOverride: can('leads:override_partner_status'),
  });
  const sel = opts.find((o) => o.to === to);
  const m = useLeadMutation(
    lead.id,
    () =>
      leadAction(lead.id, 'status', {
        to,
        reason: reason.trim() || undefined,
        evidence: evidence.trim() || undefined,
      }),
    'Status updated',
    () => {
      setOpen(false);
      setTo('');
      setReason('');
      setEvidence('');
    },
  );
  const invalid =
    !sel ||
    (sel.needsReason && reason.trim().length < 3) ||
    (sel.needsEvidence && evidence.trim().length < 10);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={opts.length === 0}
      >
        Change status
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Change lead status"
        description={
          opts.length
            ? `Currently ${titleCase(lead.status)}. Only moves allowed by the ${lead.vertical} workflow are listed.`
            : 'No further moves are allowed from this status.'
        }
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!invalid) m.mutate(undefined);
          }}
        >
          <SelectField
            label="New status"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="Select…"
            options={opts.map((o) => ({ value: o.to, label: titleCase(o.to) }))}
          />
          {sel?.needsReason && (
            <TextAreaField
              label="Reason"
              required
              hint="3 to 300 characters"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
          {sel?.needsEvidence && (
            <TextAreaField
              label="Evidence from partner"
              required
              hint="At least 10 characters. Recorded as an admin override and audited."
              maxLength={500}
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
            />
          )}
          {!wf.data && (
            <p className="text-xs text-muted">
              Showing the documented default workflow (live table needs leads:configure).
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={m.isPending} disabled={invalid}>
              Update status
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

function Reveal({ id }: { id: string }) {
  const [confirm, setConfirm] = useState(false);
  const [data, setData] = useState<{ phone: string; email: string | null } | null>(null);
  useEffect(() => () => setData(null), [id]);
  const m = useMutation({
    mutationFn: () => revealContact(id),
    onSuccess: (r) => {
      setData(r);
      setConfirm(false);
    },
    meta: { silent: false },
  });
  return (
    <div className="space-y-2">
      {data ? (
        <div className="rounded-xl bg-surface-blue p-3 text-sm" aria-live="polite">
          <p>
            Phone: <strong>{data.phone}</strong>
          </p>
          <p>
            Email: <strong>{data.email ?? 'not provided'}</strong>
          </p>
          <Button size="sm" variant="ghost" onClick={() => setData(null)}>
            Hide
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>
          Reveal contact details
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Reveal contact details?"
        confirmLabel="Reveal"
        loading={m.isPending}
        onConfirm={() => m.mutate()}
        body={
          <p>
            This action is recorded in the audit log with your name. You can reveal at most 300
            contacts per 24 hours. Use the details only for this customer’s request and do not copy
            them elsewhere.
          </p>
        }
      />
    </div>
  );
}

function Partners({ lead }: { lead: LeadDetail }) {
  const q = useQuery({
    queryKey: ['crm', 'partner-options', lead.id],
    queryFn: () => partnerOptions(lead.id),
  });
  const [pick, setPick] = useState<{ id: string; name: string } | null>(null);
  const m = useLeadMutation(
    lead.id,
    (partnerId: string) => leadAction(lead.id, 'submit-to-partner', { partnerId }),
    'Queued for delivery to partner',
    () => setPick(null),
  );
  const pending = lead.submissions.some((s) => s.status === 'PENDING');
  return (
    <Section title="Partner submission">
      {lead.status !== 'INTERESTED' && (
        <p className="mb-2 text-xs text-muted">Only leads in Interested status can be submitted.</p>
      )}
      <QueryBoundary q={q} rows={2}>
        {(opts) =>
          opts.length === 0 ? (
            <p className="text-sm text-muted">No partner options (lead has no product).</p>
          ) : (
            <ul className="space-y-2">
              {opts.map((o) => (
                <li key={o.partnerId} className="rounded-xl border border-line p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{o.partnerName}</span>
                    <span className="flex items-center gap-2">
                      <Badge tone={o.eligible ? 'success' : 'warning'}>
                        {o.eligible ? 'Eligible' : 'Not eligible'}
                      </Badge>
                      <Can perm="leads:work">
                        <Button
                          size="sm"
                          disabled={!o.eligible || lead.status !== 'INTERESTED' || pending}
                          onClick={() => setPick({ id: o.partnerId, name: o.partnerName })}
                        >
                          Submit
                        </Button>
                      </Can>
                    </span>
                  </div>
                  {o.reasons.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-xs text-muted">
                      {o.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </QueryBoundary>
      {lead.submissions.length > 0 && (
        <div className="mt-3">
          <h3 className="text-xs font-semibold uppercase text-muted">Submissions</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {lead.submissions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <StatusBadge status={s.status} />
                <ShortId id={s.partnerId} /> attempts {s.attempts}
                {s.partnerRef && <> · ref {s.partnerRef}</>}
                {s.lastError && <span className="text-danger"> · {s.lastError}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={!!pick}
        onOpenChange={(o) => !o && setPick(null)}
        title={`Submit to ${pick?.name ?? 'partner'}?`}
        confirmLabel="Submit"
        loading={m.isPending}
        onConfirm={() => pick && m.mutate(pick.id)}
        body={
          <p>
            The customer’s name, phone, city, requested amount and product will be shared with this
            partner. You may be asked for your authenticator code. Delivery is asynchronous and the
            lead moves to Partner Submitted only after delivery.
          </p>
        }
      />
    </Section>
  );
}

export default function LeadDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const q = useQuery({ queryKey: keys.lead(id), queryFn: () => getLead(id) });
  const [note, setNote] = useState('');
  const [contact, setContact] = useState({ channel: 'CALL', outcome: 'CONNECTED', note: '' });
  const [fu, setFu] = useState({ dueAt: '', note: '' });
  const [assignee, setAssignee] = useState('');
  const addNote = useLeadMutation(
    id,
    (b: string) => leadAction(id, 'notes', { body: b }),
    'Note added',
    () => setNote(''),
  );
  const addContact = useLeadMutation(
    id,
    () =>
      leadAction(id, 'contacts', {
        channel: contact.channel,
        outcome: contact.outcome,
        note: contact.note.trim() || undefined,
      }),
    'Contact logged',
    () => setContact((c) => ({ ...c, note: '' })),
  );
  const addFu = useLeadMutation(
    id,
    () =>
      leadAction(id, 'followups', {
        dueAt: new Date(fu.dueAt).toISOString(),
        note: fu.note.trim() || undefined,
      }),
    'Follow-up scheduled',
    () => setFu({ dueAt: '', note: '' }),
  );
  const assign = useLeadMutation(
    id,
    () => leadAction(id, 'assign', { userId: assignee }),
    'Lead assigned',
    () => setAssignee(''),
  );
  return (
    <>
      <QueryBoundary q={q} rows={6}>
        {(l) => (
          <div className="space-y-5">
            <PageHeader
              title={l.name}
              breadcrumbs={[{ label: 'Leads', to: '/admin/leads' }, { label: l.publicId }]}
              actions={
                <>
                  <StatusBadge status={l.status} />
                  <SlaBadge lead={l} />
                  <Can perm="leads:work">
                    <StatusChange lead={l} />
                  </Can>
                </>
              }
            />
            <Section title="Overview">
              <DetailGrid>
                <Field label="Phone">
                  <span className="font-mono">{l.phone}</span>
                </Field>
                <Field label="City">{l.city}</Field>
                <Field label="Product">{l.product?.name ?? l.category}</Field>
                <Field label="Vertical / source">
                  {l.vertical} · {l.source}
                </Field>
                <Field label="Requested amount">{formatPaise(l.requestedAmountMinor)}</Field>
                <Field label="Priority">{l.priority}</Field>
                <Field label="Assignee">
                  <ShortId id={l.assignedUserId} />
                </Field>
                <Field label="Team">
                  <ShortId id={l.teamId} />
                </Field>
                <Field label="Next follow-up">{formatDate(l.nextFollowUpAt, true)}</Field>
                <Field label="SLA due">{formatDate(l.slaDueAt, true)}</Field>
                <Field label="First contact">{formatDate(l.firstContactAt, true)}</Field>
                <Field label="Created">{formatDate(l.createdAt, true)}</Field>
                {l.disqualifiedReason && <Field label="Reason">{l.disqualifiedReason}</Field>}
                {l.duplicateOfId && (
                  <Field label="Duplicate of">
                    <Link
                      className="text-brand-deep underline"
                      to={`/admin/leads/${l.duplicateOfId}`}
                    >
                      Open original
                    </Link>
                  </Field>
                )}
                <Field label="Attribution">
                  {l.publisherId || l.campaignId ? (
                    <span className="space-x-2">
                      {l.publisherId && (
                        <Link
                          className="text-brand-deep underline"
                          to={`/admin/publishers/${l.publisherId}`}
                        >
                          Publisher <ShortId id={l.publisherId} />
                        </Link>
                      )}
                      {l.campaignId && (
                        <Link
                          className="text-brand-deep underline"
                          to={`/admin/campaigns/${l.campaignId}`}
                        >
                          Campaign <ShortId id={l.campaignId} />
                        </Link>
                      )}
                    </span>
                  ) : (
                    'Direct / none'
                  )}
                </Field>
                <Field label="Application">
                  {l.application ? (
                    <Link
                      className="text-brand-deep underline"
                      to={`/admin/applications?q=${l.application.reference}`}
                    >
                      {l.application.reference} ({titleCase(l.application.status)})
                    </Link>
                  ) : (
                    'None yet'
                  )}
                </Field>
              </DetailGrid>
              <Can perm="leads:reveal_contact">
                <div className="mt-4 border-t border-line pt-3">
                  <Reveal id={l.id} />
                </div>
              </Can>
            </Section>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Can perm="leads:work">
                <Partners lead={l} />
              </Can>
              <Section title="Assignment">
                <ul className="mb-3 space-y-1 text-sm">
                  {l.assignments.length === 0 && (
                    <li className="text-muted">No assignment history.</li>
                  )}
                  {l.assignments.map((a) => (
                    <li key={a.id}>
                      {formatDate(a.createdAt, true)} · {titleCase(a.method)} →{' '}
                      <ShortId id={a.toUserId} />
                      {a.fromUserId && (
                        <>
                          {' '}
                          from <ShortId id={a.fromUserId} />
                        </>
                      )}
                      {a.reason && <> · {a.reason}</>}
                    </li>
                  ))}
                </ul>
                <Can perm="leads:assign">
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (isUuid(assignee)) assign.mutate(undefined);
                    }}
                  >
                    <StaffPicker
                      value={assignee}
                      onChange={setAssignee}
                      label="Assign or reassign to"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      loading={assign.isPending}
                      disabled={!isUuid(assignee)}
                    >
                      Assign
                    </Button>
                  </form>
                </Can>
              </Section>
            </div>

            <Can perm="leads:work">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                <Section title="Add note">
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (note.trim()) addNote.mutate(note.trim());
                    }}
                  >
                    <TextAreaField
                      label="Note"
                      maxLength={2000}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <Button
                      size="sm"
                      type="submit"
                      loading={addNote.isPending}
                      disabled={!note.trim()}
                    >
                      Add note
                    </Button>
                  </form>
                </Section>
                <Section title="Log contact attempt">
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      addContact.mutate(undefined);
                    }}
                  >
                    <SelectField
                      label="Channel"
                      value={contact.channel}
                      onChange={(e) => setContact({ ...contact, channel: e.target.value })}
                      options={['CALL', 'SMS', 'WHATSAPP', 'EMAIL'].map((v) => ({
                        value: v,
                        label: titleCase(v),
                      }))}
                    />
                    <SelectField
                      label="Outcome"
                      value={contact.outcome}
                      onChange={(e) => setContact({ ...contact, outcome: e.target.value })}
                      options={[
                        'CONNECTED',
                        'NO_ANSWER',
                        'WRONG_NUMBER',
                        'CALL_BACK',
                        'NOT_INTERESTED',
                      ].map((v) => ({ value: v, label: titleCase(v) }))}
                    />
                    <TextField
                      label="Note"
                      maxLength={1000}
                      value={contact.note}
                      onChange={(e) => setContact({ ...contact, note: e.target.value })}
                      hint="Logging a contact does not change the status."
                    />
                    <Button size="sm" type="submit" loading={addContact.isPending}>
                      Log contact
                    </Button>
                  </form>
                </Section>
                <Section title="Schedule follow-up">
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (fu.dueAt) addFu.mutate(undefined);
                    }}
                  >
                    <TextField
                      label="Due"
                      type="datetime-local"
                      required
                      value={fu.dueAt}
                      onChange={(e) => setFu({ ...fu, dueAt: e.target.value })}
                    />
                    <TextField
                      label="Note"
                      maxLength={500}
                      value={fu.note}
                      onChange={(e) => setFu({ ...fu, note: e.target.value })}
                    />
                    <Button size="sm" type="submit" loading={addFu.isPending} disabled={!fu.dueAt}>
                      Schedule
                    </Button>
                  </form>
                </Section>
              </div>
            </Can>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Section title="Status timeline">
                <ol className="space-y-3 border-l-2 border-line pl-4">
                  {[...l.events].reverse().map((e) => (
                    <li key={e.id} className="text-sm">
                      <p className="font-semibold">
                        {e.type === 'STATUS_CHANGE' ? (
                          <>
                            {e.fromStatus ? titleCase(e.fromStatus) : 'Start'} →{' '}
                            {titleCase(e.toStatus ?? '')}
                          </>
                        ) : (
                          titleCase(e.type)
                        )}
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
              <div className="space-y-5">
                <Section title="Notes">
                  {l.notes.length === 0 ? (
                    <p className="text-sm text-muted">No notes.</p>
                  ) : (
                    <ul className="space-y-2">
                      {l.notes.map((n) => (
                        <li key={n.id} className="rounded-xl bg-surface-blue p-3 text-sm">
                          <p className="whitespace-pre-wrap">{n.body}</p>
                          <p className="mt-1 text-xs text-muted">
                            {formatDate(n.createdAt, true)} · <ShortId id={n.authorId} />
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title="Contact log">
                  {l.contacts.length === 0 ? (
                    <p className="text-sm text-muted">No contact attempts yet.</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {l.contacts.map((c) => (
                        <li key={c.id}>
                          {formatDate(c.createdAt, true)} · {titleCase(c.channel)} ·{' '}
                          {titleCase(c.outcome)}
                          {c.note && <> · {c.note}</>} · <ShortId id={c.actorId} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title="Follow-ups">
                  {l.followups.length === 0 ? (
                    <p className="text-sm text-muted">None scheduled.</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {l.followups.map((f) => (
                        <li key={f.id}>
                          {formatDate(f.dueAt, true)} ·{' '}
                          {f.completedAt ? (
                            <Badge tone="success">Completed</Badge>
                          ) : (
                            <Badge tone="warning">Open</Badge>
                          )}{' '}
                          {f.note} <ShortId id={f.assignedTo} />
                        </li>
                      ))}
                    </ul>
                  )}
                  {!can('leads:work') && null}
                </Section>
              </div>
            </div>
          </div>
        )}
      </QueryBoundary>
    </>
  );
}
