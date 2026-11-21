import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Landmark, Plus } from 'lucide-react';
import { Badge, Card, EmptyState, SelectField, TextField } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { ListSkeleton, Page } from '@/features/account/pages/common';
import { createLoan, deleteLoan, listLoans, muteSubject, rk, updateLoan } from './api';
import { MuteButton, RemindersPanel, SourceBadge } from './components';
import { isRupees, LOAN_TYPES, nextEmiDate, rupeesToPaiseString } from './logic';
import type { Loan, LoanInput } from './types';

const schema = z.object({
  lenderName: z.string().trim().min(2, 'Enter the lender name').max(100),
  loanType: z.string().min(1),
  accountRef: z
    .string()
    .refine(
      (v) => v.trim() === '' || /^[A-Za-z0-9][A-Za-z0-9 /-]{3,39}$/.test(v.trim()),
      'Account reference: 4 to 40 letters, digits, spaces, - or /',
    ),
  emi: z
    .string()
    .min(1, 'Enter your EMI')
    .refine(
      (v) => isRupees(v) && Number(v.replace(/[,\s]/g, '')) > 0,
      'Enter an amount in rupees, for example 15000',
    ),
  emiDay: z
    .string()
    .regex(/^\d{1,2}$/, 'Enter a day from 1 to 31')
    .refine((v) => Number(v) >= 1 && Number(v) <= 31, 'Enter a day from 1 to 31'),
  outstanding: z.string().refine(isRupees, 'Enter an amount in rupees'),
  tenureEndDate: z
    .string()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Choose a date'),
});
type Form = z.infer<typeof schema>;

function LoanForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const f = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: {
      lenderName: '',
      loanType: 'PERSONAL',
      accountRef: '',
      emi: '',
      emiDay: '',
      outstanding: '',
      tenureEndDate: '',
    },
  });
  const save = useMutation({
    mutationFn: (v: Form) => {
      const b: LoanInput = {
        lenderName: v.lenderName,
        loanType: v.loanType,
        emiMinor: rupeesToPaiseString(v.emi) ?? '0',
        emiDay: Number(v.emiDay),
      };
      if (v.accountRef.trim()) b.accountRef = v.accountRef.trim();
      const o = rupeesToPaiseString(v.outstanding);
      if (o) b.outstandingMinor = o;
      if (v.tenureEndDate) b.tenureEndDate = v.tenureEndDate;
      return createLoan(b);
    },
    onSuccess: () => {
      toast.success('Loan added to your tracker');
      void qc.invalidateQueries({ queryKey: rk.loans });
      void qc.invalidateQueries({ queryKey: rk.reminders });
      onDone();
    },
  });
  const e = f.formState.errors;
  return (
    <form onSubmit={f.handleSubmit((v) => save.mutate(v))} className="space-y-3" noValidate>
      <p className="rounded-lg bg-surface-blue p-3 text-xs text-muted">
        This tracker only stores what you type. It does not connect to your lender or your bank.
      </p>
      <TextField
        label="Lender"
        required
        error={e.lenderName?.message}
        {...f.register('lenderName')}
      />
      <SelectField
        label="Type of loan"
        options={LOAN_TYPES.map(([value, label]) => ({ value, label }))}
        {...f.register('loanType')}
      />
      <TextField
        label="Loan account reference (optional)"
        autoComplete="off"
        error={e.accountRef?.message}
        hint="Stored encrypted; only the last four characters are shown."
        {...f.register('accountRef')}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          label="Monthly EMI (₹)"
          required
          inputMode="decimal"
          error={e.emi?.message}
          {...f.register('emi')}
        />
        <TextField
          label="EMI due day of month"
          required
          inputMode="numeric"
          error={e.emiDay?.message}
          hint="29 to 31 means the last day of shorter months."
          {...f.register('emiDay')}
        />
        <TextField
          label="Outstanding (₹, optional)"
          inputMode="decimal"
          error={e.outstanding?.message}
          {...f.register('outstanding')}
        />
        <TextField
          label="Last EMI date (optional)"
          type="date"
          error={e.tenureEndDate?.message}
          {...f.register('tenureEndDate')}
        />
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" className="glow-btn rounded-full" loading={save.isPending}>
          Add loan
        </Button>
      </div>
    </form>
  );
}

function LoanCard({ l }: { l: Loan }) {
  const qc = useQueryClient();
  const next = nextEmiDate(l.emiDay, new Date(), l.tenureEndDate);
  const inval = () => {
    void qc.invalidateQueries({ queryKey: rk.loans });
    void qc.invalidateQueries({ queryKey: rk.reminders });
  };
  const mute = useMutation({
    mutationFn: () =>
      muteSubject({ subjectType: 'loan', subjectId: l.id, muted: !l.remindersMuted }),
    onSuccess: inval,
  });
  const [del, setDel] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteLoan(l.id),
    onSuccess: () => {
      toast.success('Loan removed');
      setDel(false);
      inval();
    },
  });
  const close = useMutation({
    mutationFn: () => updateLoan(l.id, { status: 'EXPIRED' }),
    onSuccess: inval,
  });
  return (
    <li>
      <Card className="card-premium relative overflow-hidden p-5 pl-6">
        <span
          className={`absolute inset-y-0 left-0 w-1.5 ${l.status === 'ACTIVE' ? 'bg-grad-brand' : 'bg-line'}`}
          aria-hidden="true"
        />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 gap-3">
            <span
              className="grid size-11 shrink-0 place-items-center rounded-2xl bg-surface-blue text-brand"
              aria-hidden="true"
            >
              <Landmark className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="font-display text-lg font-bold text-navy dark:text-white">
                {l.lenderName}{' '}
                <span className="font-normal text-muted">
                  · {titleCase(l.loanType)} loan
                  {l.accountRefMasked ? ` · ${l.accountRefMasked}` : ''}
                </span>
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={l.status === 'ACTIVE' ? 'info' : 'neutral'}>
                  {l.status === 'ACTIVE'
                    ? `EMI ${formatPaise(l.emiMinor)} on day ${l.emiDay}`
                    : titleCase(l.status)}
                </Badge>
                {l.status === 'ACTIVE' && next && (
                  <span className="text-muted">Next EMI {formatDate(next)}</span>
                )}
                {l.outstandingMinor && (
                  <span className="text-muted">
                    Outstanding {formatPaise(l.outstandingMinor)} (as you entered)
                  </span>
                )}
                <SourceBadge label={l.sourceLabel} />
              </p>
              {l.lenderContact ? (
                <p className="mt-1 text-xs text-muted">
                  Lender care: {l.lenderContact.lender}
                  {l.lenderContact.phone ? ` · ${l.lenderContact.phone}` : ''}
                  {l.lenderContact.email ? ` · ${l.lenderContact.email}` : ''}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <MuteButton
              muted={l.remindersMuted}
              busy={mute.isPending}
              onToggle={() => mute.mutate()}
              what={`${l.lenderName} loan`}
            />
            {l.status === 'ACTIVE' && (
              <Button
                size="sm"
                variant="ghost"
                loading={close.isPending}
                onClick={() => close.mutate()}
              >
                Mark as closed<span className="sr-only"> {l.lenderName}</span>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setDel(true)}>
              Remove<span className="sr-only"> {l.lenderName} loan</span>
            </Button>
          </div>
        </div>
        <ConfirmDialog
          open={del}
          onOpenChange={setDel}
          title="Remove this loan from the tracker?"
          danger
          confirmLabel="Remove"
          loading={remove.isPending}
          onConfirm={() => remove.mutate()}
          body="Its pending reminders are deleted. Your loan with the lender is not affected."
        />
      </Card>
    </li>
  );
}

export default function LoansPage() {
  const q = useQuery({ queryKey: rk.loans, queryFn: listLoans });
  const [adding, setAdding] = useState(false);
  return (
    <Page
      title="Loan tracker"
      description="Track the EMIs you already pay and get a reminder before each due date. Everything here is “Added by you”; nothing is fetched from lenders."
      actions={
        <Button className="glow-btn rounded-full" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          Add a loan
        </Button>
      }
    >
      {q.isLoading ? (
        <ListSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<Landmark className="size-8 text-brand" />}
          title="No loans tracked yet"
          body="Add a loan with its EMI and due day to get reminders."
          action={<Button onClick={() => setAdding(true)}>Add a loan</Button>}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4">
          {q.data.map((l) => (
            <LoanCard key={l.id} l={l} />
          ))}
        </ul>
      )}
      <RemindersPanel kinds={['EMI_DUE']} heading="EMI reminders" />
      <Modal open={adding} onOpenChange={setAdding} title="Add a loan">
        {adding && <LoanForm onDone={() => setAdding(false)} />}
      </Modal>
    </Page>
  );
}
