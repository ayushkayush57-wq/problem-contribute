import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, SelectField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, StatusBadge } from '@/components/admin/kit';
import { ApiError } from '@/lib/api/client';
import { formatDate, formatPaise } from '@/lib/formatting';
import {
  cancelPayout,
  fetchBalance,
  fetchMe,
  fetchPayoutProfile,
  fetchPayouts,
  qk,
  requestPayout,
  savePayoutProfile,
} from '../api';
import { maskLast4, payoutGate } from '../logic';
import { payoutProfileSchema } from '../schemas';
import type { Payout } from '../types';
import { PortalHeader, QueryView } from '../ui';

type PV = {
  method: 'BANK' | 'UPI';
  beneficiaryName: string;
  account: string;
  ifsc: string;
  upi: string;
  panLast4: string;
  password: string;
};

function ProfileModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<PV>({
    resolver: zodResolver(payoutProfileSchema),
    defaultValues: {
      method: 'BANK',
      beneficiaryName: '',
      account: '',
      ifsc: '',
      upi: '',
      panLast4: '',
      password: '',
    },
  });
  const method = useWatch({ control, name: 'method' });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: PV) =>
      savePayoutProfile({
        method: v.method,
        beneficiaryName: v.beneficiaryName.trim(),
        password: v.password,
        ...(v.method === 'BANK'
          ? { account: v.account.trim(), ifsc: v.ifsc.trim().toUpperCase() }
          : { upi: v.upi.trim() }),
        ...(v.panLast4.trim() ? { panLast4: v.panLast4.trim().toUpperCase() } : {}),
      }),
    onSuccess: () => {
      toast.success('Payout details saved. They need verification before you can withdraw.');
      reset();
      void qc.invalidateQueries({ queryKey: qk.profile });
      onClose();
    },
  });
  const wrongPw = m.error instanceof ApiError && m.error.status === 401;
  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          m.reset();
          reset();
          onClose();
        }
      }}
      title="Payout details"
      description="Changing details resets verification. Enter your password to confirm."
    >
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <SelectField
          label="Method"
          options={[
            { value: 'BANK', label: 'Bank account' },
            { value: 'UPI', label: 'UPI' },
          ]}
          {...register('method')}
        />
        <TextField
          label="Beneficiary name"
          required
          autoComplete="off"
          error={errors.beneficiaryName?.message}
          {...register('beneficiaryName')}
        />
        {method === 'BANK' ? (
          <>
            <TextField
              label="Account number"
              inputMode="numeric"
              autoComplete="off"
              required
              error={errors.account?.message}
              {...register('account')}
            />
            <TextField
              label="IFSC"
              autoComplete="off"
              required
              error={errors.ifsc?.message}
              className="uppercase"
              {...register('ifsc')}
            />
          </>
        ) : (
          <TextField
            label="UPI ID"
            autoComplete="off"
            required
            error={errors.upi?.message}
            {...register('upi')}
          />
        )}
        <TextField
          label="PAN last 4 (optional)"
          maxLength={4}
          autoComplete="off"
          error={errors.panLast4?.message}
          {...register('panLast4')}
        />
        <TextField
          label="Your password"
          type="password"
          autoComplete="current-password"
          required
          error={errors.password?.message ?? (wrongPw ? 'Password is incorrect' : undefined)}
          {...register('password')}
        />
        {m.isError && !wrongPw && (
          <p role="alert" className="text-sm text-danger">
            {m.error.message || 'Could not save payout details.'}
          </p>
        )}
        <p className="text-xs text-muted">
          Full account numbers are never shown again; only the last 4 digits.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Save details
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Payouts() {
  const qc = useQueryClient();
  const balance = useQuery({ queryKey: qk.balance, queryFn: fetchBalance });
  const profile = useQuery({ queryKey: qk.profile, queryFn: fetchPayoutProfile });
  const payouts = useQuery({ queryKey: qk.payouts, queryFn: fetchPayouts });
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [ack, setAck] = useState(false);
  const [cancel, setCancel] = useState<Payout | null>(null);
  const gate = payoutGate({
    publisherStatus: me.data?.status,
    payableMinor: balance.data?.payableMinor,
    profileVerification: profile.data?.verification ?? null,
    payouts: payouts.data,
    acknowledged: ack,
  });
  const req = useMutation({
    meta: { silent: true },
    mutationFn: requestPayout,
    onSuccess: (r) => {
      toast.success(`Payout of ${formatPaise(r.amountMinor, { decimals: true })} requested`);
      setConfirm(false);
      setAck(false);
      void qc.invalidateQueries({ queryKey: qk.payouts });
      void qc.invalidateQueries({ queryKey: qk.balance });
    },
  });
  const can = useMutation({
    mutationFn: (id: string) => cancelPayout(id),
    onSuccess: () => {
      toast.success('Payout cancelled');
      setCancel(null);
      void qc.invalidateQueries({ queryKey: qk.payouts });
      void qc.invalidateQueries({ queryKey: qk.balance });
    },
  });
  return (
    <>
      <PortalHeader
        title="Balance & payouts"
        description="Only confirmed commissions that have passed the hold period become payable."
      />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <QueryView q={balance} rows={1}>
          {balance.data && (
            <>
              <Card className="p-5 sm:p-6">
                <p className="text-sm text-muted">Payable now</p>
                <p className="mt-1 font-display text-3xl font-extrabold tracking-tight text-navy">
                  {formatPaise(balance.data.payableMinor, { decimals: true })}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Already net of any money reserved by an open payout. Can be negative after
                  clawbacks.
                </p>
              </Card>
              <Card className="p-5 sm:p-6">
                <p className="text-sm text-muted">Confirmed, in hold period</p>
                <p className="mt-1 font-display text-3xl font-extrabold tracking-tight text-navy">
                  {formatPaise(balance.data.confirmedHeldMinor, { decimals: true })}
                </p>
                <p className="mt-1 text-xs text-muted">{balance.data.note}</p>
              </Card>
            </>
          )}
        </QueryView>
      </div>

      <Card className="mb-6 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-navy">Payout details</h2>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            {profile.data ? 'Change details' : 'Add details'}
          </Button>
        </div>
        <QueryView q={profile} rows={1}>
          {profile.data ? (
            <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs uppercase text-muted">Method</dt>
                <dd>{profile.data.method === 'BANK' ? 'Bank account' : 'UPI'}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase text-muted">Beneficiary</dt>
                <dd>{profile.data.beneficiaryName}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase text-muted">
                  {profile.data.method === 'BANK' ? 'Account' : 'UPI ID'} ending
                </dt>
                <dd className="font-mono">{maskLast4(profile.data.last4)}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase text-muted">Verification</dt>
                <dd>
                  <StatusBadge status={profile.data.verification} />
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 text-sm text-muted">
              No payout details yet. Add a bank account or UPI ID; our team verifies it before your
              first payout.
            </p>
          )}
        </QueryView>
      </Card>

      <Card className="mb-6 p-5 sm:p-6">
        <h2 className="font-display text-lg font-bold text-navy">Request a payout</h2>
        <p className="mt-1 text-sm text-ink">
          A request withdraws your whole payable balance. There is a minimum payout amount; it is
          checked by our servers and is not shown here, so a request below it will be declined with
          a message.
        </p>
        {gate.blockers.length > 0 && (
          <ul className="mt-2 list-disc pl-5 text-sm text-warning">
            {gate.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
        <Button
          className="mt-3"
          disabled={!gate.canOpen}
          onClick={() => {
            req.reset();
            setAck(false);
            setConfirm(true);
          }}
        >
          Request payout
        </Button>
      </Card>

      <h2 className="mb-3 font-display text-lg font-bold text-navy">Payout history</h2>
      <DataTable<Payout>
        caption="Payouts"
        rows={payouts.data}
        loading={payouts.isPending}
        error={payouts.error}
        onRetry={() => void payouts.refetch()}
        rowKey={(r) => r.id}
        empty={
          <EmptyState
            title="No payouts yet"
            body="Requested payouts will appear here (latest 100)."
          />
        }
        columns={[
          { key: 'd', header: 'Requested', cell: (r) => formatDate(r.createdAt, true) },
          {
            key: 'a',
            header: 'Amount',
            align: 'right',
            cell: (r) => formatPaise(r.amountMinor, { decimals: true }),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'u', header: 'UTR', cell: (r) => r.utr ?? '—' },
          { key: 'i', header: 'Invoice', cell: (r) => r.invoiceRef ?? '—' },
          { key: 'st', header: 'Settled', cell: (r) => formatDate(r.settledAt) },
          {
            key: 'x',
            header: '',
            cell: (r) =>
              r.status === 'REQUESTED' ? (
                <Button size="sm" variant="outline" onClick={() => setCancel(r)}>
                  Cancel
                </Button>
              ) : null,
          },
        ]}
      />

      <ProfileModal open={editing} onClose={() => setEditing(false)} />
      <Modal open={confirm} onOpenChange={setConfirm} title="Confirm payout request">
        <div className="space-y-4 text-sm text-ink">
          <p>
            You are withdrawing your{' '}
            <strong>
              entire payable balance of{' '}
              {formatPaise(balance.data?.payableMinor, { decimals: true })}
            </strong>
            . You cannot choose a smaller amount.
          </p>
          <p>
            The amount is reserved immediately. You can cancel while the request is still
            “Requested”; after our team starts review it can no longer be cancelled. The minimum
            payout is enforced by our servers.
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
            />
            I understand that my whole payable balance will be withdrawn.
          </label>
          {req.isError && (
            <p role="alert" className="text-danger">
              {req.error.message}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button loading={req.isPending} disabled={!gate.canSubmit} onClick={() => req.mutate()}>
              Request payout
            </Button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={!!cancel}
        onOpenChange={(o) => !o && setCancel(null)}
        title="Cancel this payout?"
        confirmLabel="Cancel payout"
        danger
        loading={can.isPending}
        onConfirm={() => cancel && can.mutate(cancel.id)}
        body={
          <>
            The reserved {formatPaise(cancel?.amountMinor, { decimals: true })} returns to your
            payable balance.
          </>
        }
      />
    </>
  );
}
