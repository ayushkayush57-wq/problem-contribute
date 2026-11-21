import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextField } from '@/components/ui/primitives';
import { DetailGrid, Field, StatusBadge } from '@/components/admin/kit';
import { formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { docUrl, fetchDocs, fetchLead, fetchMe, qk, revealContact, reportStatus } from '../api';
import type { PartnerLeadDetail, Revealed } from '../types';
import { PHeader, QView, SlaBadge, hrs, idem, rupeesInputToPaise } from '../ui';

const NEEDS_AMOUNT = ['APPROVED', 'DISBURSED'];
const LABEL: Record<string, string> = {
  ACCEPTED: 'Accept lead',
  APPLICATION_STARTED: 'Application started',
  APPLICATION_COMPLETED: 'Application completed',
  APPROVED: 'Sanction / approve',
  REJECTED: 'Reject',
  DISBURSED: 'Disbursed',
  POLICY_ISSUED: 'Policy issued',
};

function StatusForm({ lead }: { lead: PartnerLeadDetail }) {
  const qc = useQueryClient();
  const [type, setType] = useState('');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [evidence, setEvidence] = useState('');
  const [partnerRef, setPartnerRef] = useState('');
  const [key, setKey] = useState(idem); // one idempotency key per submitted intent: a double click cannot apply twice
  const paise = amount ? rupeesInputToPaise(amount) : null;
  const amountBad = NEEDS_AMOUNT.includes(type) && amount !== '' && paise === null;
  const reasonBad = type === 'REJECTED' && reason.trim().length < 3;
  const m = useMutation({
    mutationFn: () =>
      reportStatus(lead.ref, {
        type,
        idempotencyKey: key,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(evidence.trim() ? { evidence: evidence.trim() } : {}),
        ...(partnerRef.trim() ? { partnerRef: partnerRef.trim() } : {}),
        ...(paise ? { amountMinor: paise } : {}),
      }),
    onSuccess: (r) => {
      toast.success(
        r.result === 'APPLIED'
          ? `Status updated to ${titleCase(r.status)}`
          : `Not applied (${r.result.toLowerCase()}): the lead is already at or past that stage`,
      );
      setKey(idem());
      setType('');
      setReason('');
      setAmount('');
      setEvidence('');
      void qc.invalidateQueries({ queryKey: qk.lead(lead.ref) });
      void qc.invalidateQueries({ queryKey: ['partner', 'leads'] });
    },
  });
  if (lead.allowedEvents.length === 0)
    return (
      <p className="text-sm text-muted">No further status updates are possible for this lead.</p>
    );
  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (type && !amountBad && !reasonBad && !m.isPending) m.mutate();
      }}
    >
      <SelectField
        label="Report new status"
        required
        value={type}
        onChange={(e) => setType(e.target.value)}
        placeholder="Choose…"
        options={lead.allowedEvents.map((t) => ({ value: t, label: LABEL[t] ?? titleCase(t) }))}
      />
      {NEEDS_AMOUNT.includes(type) && (
        <TextField
          label="Amount (INR)"
          inputMode="decimal"
          value={amount}
          error={amountBad ? 'Enter rupees, up to 2 decimals' : undefined}
          hint="Sanctioned / disbursed amount; used for percentage-based billing."
          onChange={(e) => setAmount(e.target.value)}
        />
      )}
      {type === 'REJECTED' && (
        <TextField
          label="Rejection reason"
          required
          value={reason}
          error={reasonBad ? 'Give a reason (3+ characters)' : undefined}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <TextField
        label="Your reference (optional)"
        value={partnerRef}
        maxLength={100}
        onChange={(e) => setPartnerRef(e.target.value)}
      />
      <TextField
        label="Evidence (optional)"
        hint="e.g. sanction letter number"
        value={evidence}
        maxLength={500}
        onChange={(e) => setEvidence(e.target.value)}
      />
      <div className="sm:col-span-2">
        <Button type="submit" loading={m.isPending} disabled={!type || amountBad || reasonBad}>
          Submit update
        </Button>
      </div>
    </form>
  );
}

function Contact({ lead }: { lead: PartnerLeadDetail }) {
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const [data, setData] = useState<Revealed | null>(null);
  const m = useMutation({ mutationFn: () => revealContact(lead.ref), onSuccess: setData });
  const canWrite = me.data && me.data.role !== 'VIEWER';
  return (
    <Card className="p-5">
      <h2 className="font-display text-lg font-bold text-navy">Contact details</h2>
      {data ? (
        <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <Field label="Name">{data.name}</Field>
          <Field label="Phone">{data.phone}</Field>
          <Field label="Email">{data.email}</Field>
        </dl>
      ) : (
        <>
          <p className="mt-2 text-sm text-muted">
            {lead.canReveal
              ? 'Revealing is recorded in the audit log with your name and the time. Only fields the customer agreed to share are shown.'
              : 'Available after you accept the lead, and only when the customer consented to share contact details.'}
          </p>
          <Button
            className="mt-3"
            variant="outline"
            disabled={!lead.canReveal || !canWrite}
            loading={m.isPending}
            onClick={() => m.mutate()}
          >
            <Eye className="size-4" aria-hidden />
            Reveal contact
          </Button>
        </>
      )}
    </Card>
  );
}

function Docs({ lead }: { lead: PartnerLeadDetail }) {
  const q = useQuery({ queryKey: qk.docs(lead.ref), queryFn: () => fetchDocs(lead.ref) });
  const m = useMutation({
    mutationFn: (id: string) => docUrl(lead.ref, id),
    onSuccess: (r) => {
      window.open(r.url, '_blank', 'noopener');
    },
  });
  return (
    <Card className="p-5">
      <h2 className="font-display text-lg font-bold text-navy">Documents</h2>
      <QView q={q} rows={1}>
        {q.data && !q.data.shared && (
          <p className="mt-2 text-sm text-muted">
            The customer has not agreed to share documents with you, or there is no application yet.
          </p>
        )}
        {q.data?.shared && q.data.items.length === 0 && (
          <p className="mt-2 text-sm text-muted">No verified documents available yet.</p>
        )}
        {q.data?.shared && q.data.items.length > 0 && (
          <ul className="mt-3 divide-y divide-line text-sm">
            {q.data.items.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  {titleCase(d.docType)}{' '}
                  <span className="text-muted">· {d.filename ?? 'file'}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  loading={m.isPending && m.variables === d.id}
                  onClick={() => m.mutate(d.id)}
                >
                  <Download className="size-4" aria-hidden />
                  Open
                </Button>
              </li>
            ))}
          </ul>
        )}
      </QView>
      <p className="mt-2 text-xs text-muted">Links are short-lived and each one is recorded.</p>
    </Card>
  );
}

export default function LeadDetail() {
  const { ref = '' } = useParams();
  const q = useQuery({ queryKey: qk.lead(ref), queryFn: () => fetchLead(ref) });
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const l = q.data;
  return (
    <>
      <PHeader
        title={`Lead ${ref}`}
        actions={
          <Link to="/partner/leads" className="text-sm text-brand underline">
            Back to inbox
          </Link>
        }
      />
      <QView q={q} rows={4}>
        {l && (
          <div className="space-y-6">
            <Card className="p-5">
              <DetailGrid>
                <Field label="Status">
                  <StatusBadge status={l.status} />
                </Field>
                <Field label="Customer">
                  {l.name} · {l.phone}
                </Field>
                <Field label="City">{l.city}</Field>
                <Field label="Product">{l.product?.name ?? l.category}</Field>
                <Field label="Requested">{formatPaise(l.requestedAmountMinor)}</Field>
                <Field label="Outcome amount">
                  {l.outcomeAmountMinor ? formatPaise(l.outcomeAmountMinor) : '—'}
                </Field>
                <Field label="Received">{formatDate(l.submittedAt, true)}</Field>
                <Field label="First response">
                  {
                    <>
                      <SlaBadge state={l.sla.firstResponse.state} />{' '}
                      <span className="text-xs text-muted">
                        {hrs(l.sla.firstResponse.elapsedHours)}
                      </span>
                    </>
                  }
                </Field>
                <Field label="Decision">
                  {
                    <>
                      <SlaBadge state={l.sla.decision.state} />{' '}
                      <span className="text-xs text-muted">{hrs(l.sla.decision.elapsedHours)}</span>
                    </>
                  }
                </Field>
                <Field label="Application">
                  {l.application
                    ? `${l.application.reference} (${titleCase(l.application.status)})`
                    : '—'}
                </Field>
                <Field label="Shared with you">
                  {l.sharedFields.map(titleCase).join(', ') || '—'}
                </Field>
              </DetailGrid>
            </Card>
            <Card className="p-5">
              <h2 className="font-display text-lg font-bold text-navy">Update status</h2>
              <p className="mb-4 mt-1 text-sm text-muted">
                Updates use the same checks as signed webhooks. A lead never moves backwards, and
                repeating an update is safe.
              </p>
              {me.data?.role === 'VIEWER' ? (
                <p className="text-sm text-muted">Your role is read-only.</p>
              ) : (
                <StatusForm lead={l} />
              )}
            </Card>
            <Contact lead={l} />
            <Docs lead={l} />
            <Card className="p-5">
              <h2 className="font-display text-lg font-bold text-navy">History</h2>
              <ol className="mt-3 space-y-2 text-sm">
                {l.timeline.map((t) => (
                  <li key={t.id} className="flex flex-wrap gap-x-3">
                    <span className="text-muted">{formatDate(t.at, true)}</span>
                    <span>{t.status ? titleCase(t.status) : titleCase(t.type)}</span>
                    <span className="text-muted">by {titleCase(t.by)}</span>
                    {t.evidence && <span className="text-muted">· {t.evidence}</span>}
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        )}
      </QView>
    </>
  );
}
