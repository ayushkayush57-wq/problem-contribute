import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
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
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { Can } from '@/lib/auth/guards';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import { aq, decideEmployer, type AdminEmployer } from '@/features/vault/api';

const STATUSES = ['PENDING', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'WAIVED'];
const METHODS = ['PAYSLIP', 'HR_EMAIL', 'BANK_CREDIT', 'EPFO', 'GST', 'MANUAL_CALL'].map((m) => ({
  value: m,
  label: titleCase(m),
}));
const DEFAULTS = { status: '' };

function DecisionDialog({ row, onClose }: { row: AdminEmployer | null; onClose: () => void }) {
  return (
    <Modal
      open={!!row}
      onOpenChange={(o) => !o && onClose()}
      title="Employer verification"
      description={row ? `${row.employerName} · ${row.applicationReference}` : undefined}
    >
      {row && <DecisionBody key={row.id} row={row} onClose={onClose} />}
    </Modal>
  );
}
function DecisionBody({ row, onClose }: { row: AdminEmployer; onClose: () => void }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState(row.status === 'PENDING' ? 'IN_PROGRESS' : 'VERIFIED');
  const [method, setMethod] = useState(row.method);
  const [evidence, setEvidence] = useState('');
  const [note, setNote] = useState('');
  const needsEvidence = status === 'VERIFIED';
  const needsNote = status === 'FAILED' || status === 'WAIVED';
  const bad =
    (needsEvidence && !/^[A-Za-z0-9][A-Za-z0-9_:.-]{2,79}$/.test(evidence.trim())) ||
    (needsNote && note.trim().length < 3);
  const save = useMutation({
    mutationFn: () =>
      decideEmployer(row.id, {
        status,
        ...(status === 'WAIVED' ? {} : { method }),
        ...(needsEvidence ? { evidenceRef: evidence.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success('Decision saved');
      void qc.invalidateQueries({ queryKey: aq.employer });
      onClose();
    },
  });
  const options = (
    row.status === 'PENDING'
      ? ['IN_PROGRESS', 'VERIFIED', 'FAILED', 'WAIVED']
      : ['VERIFIED', 'FAILED', 'WAIVED']
  ).map((s) => ({ value: s, label: titleCase(s) }));
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) save.mutate();
      }}
    >
      <p className="text-sm text-muted">
        Customer entered: {row.employerName}. Requested method: {titleCase(row.method)}
        {row.contactMasked ? `, HR contact ${row.contactMasked}` : ''}.
      </p>
      <SelectField
        label="Decision"
        value={status}
        onChange={(e) => setStatus(e.target.value)}
        options={options}
      />
      {status !== 'WAIVED' && (
        <SelectField
          label="Method used"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          options={METHODS}
        />
      )}
      {needsEvidence && (
        <TextField
          label="Evidence reference"
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          hint="An opaque id (document or KYC record id, call log id). Not free text, no personal data."
          required
        />
      )}
      <TextAreaField
        label={needsNote ? 'Reason (shown to the customer)' : 'Message to the customer (optional)'}
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
        required={needsNote}
        hint="Keep it short. No personal data, no internal remarks."
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending} disabled={bad}>
          Save decision
        </Button>
      </div>
    </form>
  );
}

export default function EmployerQueuePage() {
  const { values, set, page } = useUrlFilters(DEFAULTS);
  const q = usePagedQuery<AdminEmployer>(aq.employer, '/admin/employer-verifications', {
    page,
    pageSize: 25,
    status: values.status,
  });
  const [open, setOpen] = useState<AdminEmployer | null>(null);
  return (
    <>
      <PageHeader
        title="Employer verification"
        description="Open requests, oldest first. Verifying needs an evidence reference; failing or waiving needs a reason the customer will see. Every decision is audited."
      />
      <div className="mb-4">
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={STATUSES}
          all="Open (pending and in progress)"
        />
      </div>
      <DataTable
        caption="Employer verification requests"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(r) => r.id}
        columns={[
          { key: 'e', header: 'Employer', cell: (r) => r.employerName },
          {
            key: 'a',
            header: 'Application',
            cell: (r) => (
              <Link
                className="font-semibold text-brand hover:underline"
                to={`/admin/applications/${r.applicationId}`}
              >
                {r.applicationReference}
              </Link>
            ),
          },
          { key: 'm', header: 'Method', cell: (r) => titleCase(r.method) },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'c', header: 'Requested', cell: (r) => formatDate(r.createdAt) },
          { key: 'n', header: 'Note', cell: (r) => r.note ?? '—' },
          {
            key: 'x',
            header: 'Action',
            cell: (r) =>
              r.status === 'PENDING' || r.status === 'IN_PROGRESS' ? (
                <Can perm="employer:verify">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setOpen(r)}
                    aria-label={`Review ${r.employerName}`}
                  >
                    Review
                  </Button>
                </Can>
              ) : (
                <span className="text-muted">Decided</span>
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
      <DecisionDialog row={open} onClose={() => setOpen(null)} />
    </>
  );
}
