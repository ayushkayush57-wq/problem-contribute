import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextField, TextAreaField } from '@/components/ui/primitives';
import { PageSpinner, ErrorState } from '@/components/feedback/feedback';
import {
  ConfirmDialog,
  DataTable,
  DetailGrid,
  Field,
  PageHeader,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate, titleCase } from '@/lib/formatting';
import { ApiError } from '@/lib/api/client';
import {
  K,
  getPayoutProfile,
  getPublisher,
  getPublisherLedger,
  publisherAction,
  upsertVerification,
  verifyPayoutProfile,
} from './api';
import { Money, Notice, Tabs, useAction, ShortId } from './ui';
import {
  PUBLISHER_ACTION_PERM,
  PUBLISHER_NEEDS_REASON,
  canEditVerifications,
  legalPublisherActions,
  type PublisherAction,
} from './lib/transitions';
import type {
  LedgerEntry,
  PublisherDetail as PD,
  Verification,
  VerificationKind,
  VerificationStatus,
} from './types';

const ACTION_COPY: Record<PublisherAction, { label: string; body: string; danger?: boolean }> = {
  'start-review': {
    label: 'Start review',
    body: 'Moves the publisher to UNDER_REVIEW and records you as the reviewer. An IDENTITY verification must already exist. You will not be able to approve this publisher yourself.',
  },
  approve: {
    label: 'Approve',
    body: 'Requires IDENTITY to be VERIFIED (and SOCIAL for influencers). The approver must differ from the person who started the review. Needs step-up verification.',
  },
  reject: {
    label: 'Reject',
    body: 'Rejecting is final. A reason is required and kept in the audit log.',
    danger: true,
  },
  activate: {
    label: 'Activate',
    body: 'Lets the publisher create links and request payouts. Links revoked by an earlier suspension are not restored.',
  },
  suspend: {
    label: 'Suspend',
    body: 'Revokes ALL of the publisher’s active tracking links permanently (re-activating does not restore them).',
    danger: true,
  },
  terminate: {
    label: 'Terminate',
    body: 'Final. Revokes all links and all sessions.',
    danger: true,
  },
};

export default function PublisherDetail() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: [...K.publishers, id], queryFn: () => getPublisher(id) });
  if (q.isLoading) return <PageSpinner />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  return (
    <>
      <PageHeader
        title={p.displayName}
        breadcrumbs={[{ label: 'Publishers', to: '/admin/publishers' }, { label: p.publicId }]}
        description={`${titleCase(p.type)} · ${p.email}`}
        actions={<Actions p={p} />}
      />
      <div className="mb-4 flex items-center gap-3">
        <StatusBadge status={p.status} />
        {p.statusReason && <span className="text-sm text-muted">Reason: {p.statusReason}</span>}
      </div>
      <Tabs
        tabs={[
          { value: 'profile', label: 'Profile', content: <Profile p={p} /> },
          { value: 'verifications', label: 'Verifications', content: <Verifications p={p} /> },
          {
            value: 'ledger',
            label: 'Ledger',
            content: (
              <Can
                perm="commissions:view"
                fallback={<Notice>You need commissions:view to see the ledger.</Notice>}
              >
                <Ledger id={p.id} />
              </Can>
            ),
          },
          { value: 'payout', label: 'Payout profile', content: <PayoutProfile id={p.id} /> },
        ]}
      />
    </>
  );
}

function Actions({ p }: { p: PD }) {
  const { can } = useAuth();
  const [act, setAct] = useState<PublisherAction | null>(null);
  const m = useAction(
    (v: { a: PublisherAction; reason?: string }) => publisherAction(p.id, v.a, v.reason),
    [K.publishers],
    'Publisher updated',
    () => setAct(null),
  );
  const actions = legalPublisherActions(p.status).filter((a) => can(PUBLISHER_ACTION_PERM[a]));
  return (
    <>
      {actions.map((a) => (
        <Button
          key={a}
          size="sm"
          variant={
            ACTION_COPY[a].danger
              ? 'danger'
              : a === 'approve' || a === 'activate'
                ? 'primary'
                : 'outline'
          }
          onClick={() => setAct(a)}
        >
          {ACTION_COPY[a].label}
        </Button>
      ))}
      {act && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAct(null)}
          title={`${ACTION_COPY[act].label} ${p.displayName}?`}
          body={ACTION_COPY[act].body}
          confirmLabel={ACTION_COPY[act].label}
          danger={ACTION_COPY[act].danger}
          loading={m.isPending}
          reason={
            PUBLISHER_NEEDS_REASON.includes(act)
              ? { label: 'Reason (5–500 characters)', min: 5, max: 500 }
              : undefined
          }
          onConfirm={(reason) => m.mutate({ a: act, reason })}
        />
      )}
    </>
  );
}

function Profile({ p }: { p: PD }) {
  return (
    <Card className="space-y-6 p-5">
      <DetailGrid>
        <Field label="Public ID">{p.publicId}</Field>
        <Field label="Type">{titleCase(p.type)}</Field>
        <Field label="Status">
          <StatusBadge status={p.status} />
        </Field>
        <Field label="Email">{p.email}</Field>
        <Field label="Organisation type">{p.orgType}</Field>
        <Field label="Website">{p.website}</Field>
        <Field label="Content category">{p.contentCategory}</Field>
        <Field label="Registered">{formatDate(p.createdAt, true)}</Field>
        <Field label="Approved">{formatDate(p.approvedAt, true)}</Field>
        <Field label="Traffic sources">{p.trafficSources.join(', ') || '—'}</Field>
        <Field label="Promotion methods">{p.promoMethods.join(', ') || '—'}</Field>
      </DetailGrid>
      <div>
        <h3 className="mb-2 text-sm font-bold">Social profiles</h3>
        {p.socialProfiles.length === 0 ? (
          <p className="text-sm text-muted">None provided.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {p.socialProfiles.map((s, i) => (
              <li key={i}>
                {s.platform}: {s.url}
                {s.followers !== undefined && ` · ${s.followers.toLocaleString('en-IN')} followers`}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function Verifications({ p }: { p: PD }) {
  const { can } = useAuth();
  const [editing, setEditing] = useState<VerificationKind>('IDENTITY');
  const existing = (k: VerificationKind) => p.verifications.find((v) => v.kind === k);
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <DataTable<Verification>
        caption="Verifications"
        rows={p.verifications}
        rowKey={(r) => r.id}
        empty={
          <Notice>
            No verifications recorded. Record an IDENTITY verification before starting review.
          </Notice>
        }
        columns={[
          { key: 'k', header: 'Kind', cell: (r) => r.kind },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'r', header: 'Reference', cell: (r) => r.reference ?? '—' },
          { key: 'n', header: 'Notes', cell: (r) => r.notes ?? '—' },
          { key: 'd', header: 'Reviewed', cell: (r) => formatDate(r.reviewedAt) },
          ...(can('publishers:review') && canEditVerifications(p.status)
            ? [
                {
                  key: 'a',
                  header: '',
                  cell: (r: Verification) => (
                    <Button size="sm" variant="ghost" onClick={() => setEditing(r.kind)}>
                      Edit
                    </Button>
                  ),
                },
              ]
            : []),
        ]}
      />
      <Can perm="publishers:review">
        {canEditVerifications(p.status) ? (
          <VerificationForm
            key={editing + (existing(editing)?.status ?? '')}
            p={p}
            kind={editing}
            onKind={setEditing}
            current={existing(editing)}
          />
        ) : (
          <Notice tone="warning">
            This publisher is {titleCase(p.status)}; verifications can no longer be changed.
          </Notice>
        )}
      </Can>
    </div>
  );
}
interface VForm {
  kind: VerificationKind;
  status: VerificationStatus;
  reference: string;
  notes: string;
}
function VerificationForm({
  p,
  kind,
  onKind,
  current,
}: {
  p: PD;
  kind: VerificationKind;
  onKind: (k: VerificationKind) => void;
  current?: Verification;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<VForm>({
    defaultValues: {
      kind,
      status: current?.status ?? 'PENDING',
      reference: current?.reference ?? '',
      notes: current?.notes ?? '',
    },
  });
  const m = useAction(
    (v: VForm) =>
      upsertVerification(p.id, {
        kind: v.kind,
        status: v.status,
        ...(v.reference ? { reference: v.reference } : {}),
        ...(v.notes ? { notes: v.notes } : {}),
      }),
    [K.publishers],
    'Verification saved',
  );
  return (
    <Card className="space-y-4 p-5">
      <h3 className="font-bold">Record verification</h3>
      <Notice tone="warning" title="Do not enter document numbers">
        Put only an internal case or ticket reference. Never type Aadhaar, PAN, account numbers or
        other identity document numbers here.
      </Notice>
      <form className="space-y-4" onSubmit={handleSubmit((v) => m.mutate(v))} noValidate>
        <SelectField
          label="Kind"
          {...register('kind', { onChange: (e) => onKind(e.target.value) })}
          options={['IDENTITY', 'BUSINESS', 'SOCIAL', 'BANK'].map((v) => ({
            value: v,
            label: titleCase(v),
          }))}
        />
        <SelectField
          label="Status"
          {...register('status')}
          options={['PENDING', 'VERIFIED', 'REJECTED'].map((v) => ({
            value: v,
            label: titleCase(v),
          }))}
        />
        <TextField
          label="Reference (max 200)"
          maxLength={200}
          {...register('reference', { maxLength: 200 })}
          error={errors.reference?.message}
        />
        <TextAreaField
          label="Notes (max 500)"
          maxLength={500}
          {...register('notes', { maxLength: 500 })}
        />
        <Button type="submit" loading={m.isPending}>
          Save verification
        </Button>
      </form>
    </Card>
  );
}

function Ledger({ id }: { id: string }) {
  const q = useQuery({
    queryKey: [...K.publishers, id, 'ledger'],
    queryFn: () => getPublisherLedger(id),
  });
  if (q.isLoading) return <PageSpinner />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Card className="p-4">
          <p className="text-xs uppercase text-muted">Confirmed, in hold (PENDING bucket)</p>
          <p className="text-xl font-extrabold">
            <Money v={q.data.balances.pendingMinor} signed />
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase text-muted">Payable (PAYABLE bucket)</p>
          <p className="text-xl font-extrabold">
            <Money v={q.data.balances.payableMinor} signed />
          </p>
        </Card>
      </div>
      <p className="text-xs text-muted">
        Balances are computed by the server from the ledger. This view shows the most recent 200
        entries only (no paging).
      </p>
      <DataTable<LedgerEntry>
        caption="Ledger entries"
        rows={q.data.entries}
        rowKey={(r) => r.id}
        columns={[
          { key: 'd', header: 'When', cell: (r) => formatDate(r.createdAt, true) },
          { key: 'b', header: 'Bucket', cell: (r) => titleCase(r.bucket) },
          { key: 't', header: 'Type', cell: (r) => titleCase(r.entryType) },
          {
            key: 'a',
            header: 'Amount',
            align: 'right',
            cell: (r) => <Money v={r.amountMinor} signed />,
          },
          { key: 'c', header: 'Commission', cell: (r) => <ShortId id={r.commissionId} /> },
          { key: 'p', header: 'Payout', cell: (r) => <ShortId id={r.payoutId} /> },
          { key: 'r', header: 'Reason', cell: (r) => r.reason ?? '—' },
        ]}
      />
    </div>
  );
}

function PayoutProfile({ id }: { id: string }) {
  const { can } = useAuth();
  const [verdict, setVerdict] = useState<'VERIFIED' | 'REJECTED' | null>(null);
  const profile = useQuery({
    queryKey: [...K.publishers, id, 'payout-profile'],
    queryFn: () => getPayoutProfile(id),
    enabled: can('payouts:verify_profile'),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
  const notFound = profile.error instanceof ApiError && profile.error.status === 404;
  const m = useAction(
    (v: 'VERIFIED' | 'REJECTED') => verifyPayoutProfile(id, v),
    [K.payouts, [...K.publishers, id, 'payout-profile']],
    'Payout profile decision recorded',
    () => setVerdict(null),
  );
  return (
    <Card className="space-y-4 p-5">
      <Can
        perm="payouts:verify_profile"
        fallback={
          <Notice>
            You need the payouts:verify_profile permission to view or decide on payout profiles.
          </Notice>
        }
      >
        {profile.isLoading ? (
          <PageSpinner />
        ) : notFound ? (
          <Notice title="No payout profile">
            This publisher has not added payout details yet, so there is nothing to verify.
          </Notice>
        ) : profile.error ? (
          <ErrorState error={profile.error} onRetry={() => profile.refetch()} />
        ) : (
          profile.data && (
            <>
              <DetailGrid>
                <Field label="Method">
                  {profile.data.method === 'UPI' ? 'UPI' : 'Bank account'}
                </Field>
                <Field label="Beneficiary name">{profile.data.beneficiaryName}</Field>
                <Field label="Account (masked)">
                  <code>{profile.data.masked}</code>
                </Field>
                <Field label="Verification">
                  <StatusBadge status={profile.data.verification} />
                </Field>
                <Field label="Profile version">{profile.data.version}</Field>
                <Field label="Last changed">{formatDate(profile.data.updatedAt, true)}</Field>
                <Field label="Last decision">{formatDate(profile.data.verifiedAt, true)}</Field>
              </DetailGrid>
              <p className="text-xs text-muted">
                The full account number or UPI id is never shown to staff. Viewing this profile is
                recorded in the audit log. Any edit by the publisher resets it to unverified.
              </p>
            </>
          )
        )}
        {profile.data && (
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => setVerdict('VERIFIED')}
              disabled={profile.data.verification === 'VERIFIED'}
            >
              Verify payout profile
            </Button>
            <Button
              variant="danger"
              onClick={() => setVerdict('REJECTED')}
              disabled={profile.data.verification === 'REJECTED'}
            >
              Reject payout profile
            </Button>
          </div>
        )}
      </Can>
      {verdict && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setVerdict(null)}
          title={`${verdict === 'VERIFIED' ? 'Verify' : 'Reject'} payout profile?`}
          danger={verdict === 'REJECTED'}
          loading={m.isPending}
          body="Requires step-up verification. If the publisher has no payout profile the server answers 404. Any later edit by the publisher resets the profile to unverified."
          confirmLabel={verdict === 'VERIFIED' ? 'Verify' : 'Reject'}
          onConfirm={() => m.mutate(verdict)}
        />
      )}
    </Card>
  );
}
