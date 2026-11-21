import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import {
  ConfirmDialog,
  DataTable,
  DetailGrid,
  Field,
  PageHeader,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { formatBps, formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { K, commissionAction, getCommission, rejectCommission, useNameLookups } from './api';
import { Money, Notice, ShortId, useAction } from './ui';
import type { CommissionDetail as CDt, LedgerEntry } from './types';

type Dlg = 'validate' | 'reject' | 'recalculate' | null;

export default function CommissionDetail() {
  const { id = '' } = useParams();
  const names = useNameLookups();
  const q = useQuery({ queryKey: [...K.commissions, id], queryFn: () => getCommission(id) });
  const [dlg, setDlg] = useState<Dlg>(null);
  const done = () => setDlg(null);
  const inv = [K.commissions, K.finance, K.publishers];
  const val = useAction(() => commissionAction(id, 'validate'), inv, 'Commission confirmed', done);
  const rec = useAction(
    () => commissionAction(id, 'recalculate'),
    inv,
    'Commission recalculated',
    done,
  );
  const rej = useAction(
    (reason: string) => rejectCommission(id, reason),
    inv,
    'Commission rejected',
    done,
  );
  if (q.isLoading) return <PageSpinner />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data;
  const unconfirmed = c.status === 'PENDING' || c.status === 'UNDER_VALIDATION';
  const uv = c.status === 'UNDER_VALIDATION';
  const zero = c.amountMinor === '0';
  return (
    <>
      <PageHeader
        title="Commission"
        breadcrumbs={[
          { label: 'Commissions', to: '/admin/commissions' },
          { label: id.slice(0, 8) },
        ]}
        actions={
          unconfirmed && (
            <Can perm="commissions:validate">
              {uv && (
                <Button size="sm" variant="outline" onClick={() => setDlg('recalculate')}>
                  Recalculate
                </Button>
              )}
              <Button size="sm" disabled={uv && zero} onClick={() => setDlg('validate')}>
                Validate
              </Button>
              <Button size="sm" variant="danger" onClick={() => setDlg('reject')}>
                Reject
              </Button>
            </Can>
          )
        }
      />
      <div className="space-y-5">
        {uv && (
          <Notice tone="warning" title="Under validation">
            {zero
              ? 'The amount is ₹0 because no usable rule or basis was found. Validating would confirm a zero commission, so Validate is disabled. Fix the cause (for example propose a commission rule, wait for its approval) and run Recalculate first.'
              : 'Run Recalculate first to make sure the amount reflects the current rules before validating.'}
          </Notice>
        )}
        <Card className="p-5">
          <DetailGrid>
            <Field label="Status">
              <StatusBadge status={c.status} />
            </Field>
            <Field label="Amount">
              <Money v={c.amountMinor} />
            </Field>
            <Field label="Reason">{c.statusReason ? titleCase(c.statusReason) : '—'}</Field>
            <Field label="Publisher">
              <Link
                className="font-semibold text-brand underline underline-offset-2"
                to={`/admin/publishers/${c.publisherId}`}
              >
                {names.publisher(c.publisherId)}
              </Link>
            </Field>
            <Field label="Campaign">
              <Link
                className="font-semibold text-brand underline underline-offset-2"
                to={`/admin/campaigns/${c.campaignId}`}
              >
                {names.campaign(c.campaignId)}
              </Link>
            </Field>
            <Field label="Conversion">
              <ShortId id={c.conversionId} />
            </Field>
            <Field label="Confirmed">{formatDate(c.confirmedAt, true)}</Field>
            <Field label="Hold until">{formatDate(c.holdUntil, true)}</Field>
            <Field label="Payable since">{formatDate(c.payableAt, true)}</Field>
            <Field label="Payout">
              <ShortId id={c.payoutId} />
            </Field>
          </DetailGrid>
        </Card>
        <Calc c={c} />
        <section aria-labelledby="lg">
          <h2 id="lg" className="mb-2 font-bold">
            Ledger entries
          </h2>
          <DataTable<LedgerEntry>
            caption="Ledger"
            rows={c.ledger}
            rowKey={(r) => r.id}
            empty={
              <Notice>No ledger entries: unconfirmed commissions are not in any balance.</Notice>
            }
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
              { key: 'r', header: 'Reason', cell: (r) => r.reason ?? '—' },
            ]}
          />
        </section>
      </div>
      <ConfirmDialog
        open={dlg === 'validate'}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Confirm this commission?"
        confirmLabel="Validate"
        loading={val.isPending}
        onConfirm={() => val.mutate(undefined)}
        body={
          <p>
            The commission becomes CONFIRMED with a hold period before it turns payable.{' '}
            {uv
              ? 'It is still under validation: only continue if you have already recalculated and the amount above is correct.'
              : ''}{' '}
            It may fail if the campaign budget is exhausted.
          </p>
        }
      />
      <ConfirmDialog
        open={dlg === 'recalculate'}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Recalculate?"
        confirmLabel="Recalculate"
        loading={rec.isPending}
        onConfirm={() => rec.mutate(undefined)}
        body="Re-evaluates the amount using the rules effective now. It stays under validation; validate afterwards. Fails with “No rule applies yet” if there is still no rule."
      />
      <ConfirmDialog
        open={dlg === 'reject'}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Reject this commission?"
        danger
        confirmLabel="Reject"
        loading={rej.isPending}
        reason={{ label: 'Reason (5–300 characters)', min: 5, max: 300 }}
        body="Rejection is final. Only unconfirmed commissions can be rejected."
        onConfirm={(r) => rej.mutate(r ?? '')}
      />
    </>
  );
}

function Calc({ c }: { c: CDt }) {
  const calc = c.calc as Record<string, unknown>;
  const rows: [string, string][] = [];
  const s = (k: string) =>
    calc[k] === undefined || calc[k] === null ? undefined : String(calc[k]);
  if (s('source')) rows.push(['Source', titleCase(s('source') ?? '')]);
  if (s('model')) rows.push(['Model', titleCase(s('model') ?? '')]);
  if (s('fixedPerConversionMinor'))
    rows.push([
      'Participant fixed amount',
      formatPaise(s('fixedPerConversionMinor'), { decimals: true }),
    ]);
  if (s('basisMinor')) rows.push(['Basis', formatPaise(s('basisMinor'), { decimals: true })]);
  if (s('monthCount')) rows.push(['Qualifying conversions this month', s('monthCount') ?? '']);
  if (calc.tier !== undefined)
    rows.push([
      'Tier applied',
      typeof calc.tier === 'object' ? JSON.stringify(calc.tier) : String(calc.tier),
    ]);
  if (calc.capped) rows.push(['Capped', 'Yes, limited by the rule’s per-conversion maximum']);
  if (s('error')) rows.push(['Error', s('error') ?? '']);
  if (s('recalculatedBy')) rows.push(['Recalculated by', s('recalculatedBy') ?? '']);
  return (
    <Card className="space-y-3 p-5">
      <h2 className="font-bold">Calculation</h2>
      {rows.length ? (
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs uppercase text-muted">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted">No calculation details recorded.</p>
      )}
      {c.rule && (
        <div className="border-t border-line pt-3 text-sm">
          <p className="font-medium">Rule: {c.rule.name}</p>
          <p className="text-muted">
            {titleCase(c.rule.model)} · trigger {titleCase(c.rule.trigger)}
            {c.rule.fixedMinor
              ? ` · fixed ${formatPaise(c.rule.fixedMinor, { decimals: true })}`
              : ''}
            {c.rule.percentBps !== null ? ` · ${formatBps(c.rule.percentBps)}` : ''}
            {c.rule.tiers.length ? ` · ${c.rule.tiers.length} tiers` : ''}
          </p>
        </div>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted">Raw calculation data</summary>
        <pre className="mt-2 overflow-x-auto rounded-xl bg-surface-blue p-3">
          {JSON.stringify(c.calc, null, 2)}
        </pre>
      </details>
    </Card>
  );
}
