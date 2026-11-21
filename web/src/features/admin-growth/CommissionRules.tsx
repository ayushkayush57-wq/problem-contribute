import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { DataTable, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { formatBps, formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { K, endRule, listRules, proposeAdjustment, proposeRule, useNameLookups } from './api';
import { Notice, ShortId, useAction } from './ui';
import {
  buildRuleBody,
  rupeesToMinor,
  type RuleFormValues,
  type TierDraft,
} from './lib/converters';
import { CONVERSION_TYPES, type ApprovalAck, type CommissionRule } from './types';

export default function CommissionRules() {
  const q = useQuery({ queryKey: K.rules, queryFn: listRules });
  const names = useNameLookups();
  const [mode, setMode] = useState<'rule' | 'adjust' | null>(null);
  const [end, setEnd] = useState<CommissionRule | null>(null);
  const [ack, setAck] = useState<ApprovalAck | null>(null);
  const scope = (r: CommissionRule) =>
    r.publisherId && r.campaignId ? (
      `${names.publisher(r.publisherId)} on ${names.campaign(r.campaignId)}`
    ) : r.campaignId ? (
      names.campaign(r.campaignId)
    ) : r.publisherId ? (
      names.publisher(r.publisherId)
    ) : r.productId ? (
      <>
        Product <ShortId id={r.productId} />
      </>
    ) : r.categoryId ? (
      <>
        Category <ShortId id={r.categoryId} />
      </>
    ) : (
      'Global'
    );
  const terms = (r: CommissionRule) => {
    const parts = [
      r.fixedMinor ? formatPaise(r.fixedMinor, { decimals: true }) : null,
      r.percentBps !== null ? formatBps(r.percentBps) : null,
      r.tiers.length ? `${r.tiers.length} tiers` : null,
    ].filter(Boolean);
    return (
      parts.join(' + ') +
      (r.maxPerConversionMinor
        ? ` (max ${formatPaise(r.maxPerConversionMinor, { decimals: true })})`
        : '')
    );
  };
  return (
    <>
      <PageHeader
        title="Commission rules"
        description="New rules and balance adjustments are proposals: another user must approve them under Approvals before they take effect."
        actions={
          <>
            <Can perm="commissions:manage_rules">
              <Button
                onClick={() => {
                  setAck(null);
                  setMode('rule');
                }}
              >
                <Plus className="size-4" />
                Propose rule
              </Button>
            </Can>
            <Can perm="commissions:adjust">
              <Button
                variant="outline"
                onClick={() => {
                  setAck(null);
                  setMode('adjust');
                }}
              >
                Propose adjustment
              </Button>
            </Can>
          </>
        }
      />
      {ack && (
        <div className="mb-4">
          <Notice title="Proposal submitted for approval">
            Nothing has been applied yet. Approval id <code>{ack.approvalId}</code>.{' '}
            <Link
              className="font-semibold text-brand underline"
              to={`/admin/approvals/${ack.approvalId}`}
            >
              Open the approval request
            </Link>
            , then a different user with approval rights must approve it.
          </Notice>
        </div>
      )}
      <div className="mb-4">
        <Notice>
          Pending proposals do not appear in this list. Precedence: publisher+campaign, campaign,
          publisher, product, category, global; then lower priority number; then newer effective
          date. Rules cannot be edited, only ended.
        </Notice>
      </div>
      <DataTable<CommissionRule>
        caption="Commission rules"
        rows={q.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'n',
            header: 'Rule',
            cell: (r) => (
              <div>
                <p className="font-medium">{r.name}</p>
                <p className="text-xs text-muted">Priority {r.priority}</p>
              </div>
            ),
          },
          { key: 't', header: 'Trigger', cell: (r) => titleCase(r.trigger) },
          { key: 'm', header: 'Model', cell: (r) => titleCase(r.model) },
          { key: 'v', header: 'Terms', cell: terms },
          { key: 's', header: 'Scope', cell: scope },
          {
            key: 'e',
            header: 'Effective',
            cell: (r) =>
              `${formatDate(r.effectiveFrom)} – ${r.effectiveTo ? formatDate(r.effectiveTo) : 'open'}`,
          },
          {
            key: 'a',
            header: 'State',
            cell: (r) => (
              <StatusBadge
                status={
                  r.active && (!r.effectiveTo || new Date(r.effectiveTo) > new Date())
                    ? 'ACTIVE'
                    : 'CANCELLED'
                }
              />
            ),
          },
          {
            key: 'x',
            header: '',
            cell: (r) =>
              !r.effectiveTo || new Date(r.effectiveTo) > new Date() ? (
                <Can perm="commissions:manage_rules">
                  <Button size="sm" variant="outline" onClick={() => setEnd(r)}>
                    End
                  </Button>
                </Can>
              ) : null,
          },
        ]}
      />
      {mode === 'rule' && <RuleDialog onClose={() => setMode(null)} onAck={setAck} />}
      {mode === 'adjust' && <AdjustDialog onClose={() => setMode(null)} onAck={setAck} />}
      {end && <EndDialog rule={end} onClose={() => setEnd(null)} />}
    </>
  );
}

const emptyTier = (): TierDraft => ({ minCount: '', fixed: '', percent: '' });
const initial = (): RuleFormValues => ({
  name: '',
  trigger: 'PARTNER_CONFIRMED',
  model: '',
  scopeKind: '',
  scopeId: '',
  fixed: '',
  percent: '',
  maxPer: '',
  priority: '100',
  effectiveFrom: '',
  effectiveTo: '',
  tiers: [emptyTier()],
});

function RuleDialog({ onClose, onAck }: { onClose: () => void; onAck: (a: ApprovalAck) => void }) {
  const names = useNameLookups();
  const [v, setV] = useState<RuleFormValues>(initial());
  const [errs, setErrs] = useState<Partial<Record<string, string>>>({});
  const m = useAction(
    (body: Record<string, unknown>) => proposeRule(body),
    [K.rules],
    'Proposal submitted',
    (a) => {
      onAck(a as ApprovalAck);
      onClose();
    },
  );
  const set = <K2 extends keyof RuleFormValues>(k: K2, val: RuleFormValues[K2]) =>
    setV((s) => ({ ...s, [k]: val }));
  const setTier = (i: number, patch: Partial<TierDraft>) =>
    set(
      'tiers',
      v.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)),
    );
  const needFixed = v.model === 'FIXED' || v.model === 'HYBRID';
  const needPct = v.model === 'PERCENT' || v.model === 'HYBRID';
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = buildRuleBody(v);
    setErrs(r.errors);
    if (r.body) m.mutate(r.body);
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      side
      title="Propose commission rule"
      description="Submitting needs step-up verification. The rule only exists after someone else approves it."
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextField
          label="Name"
          required
          value={v.name}
          onChange={(e) => set('name', e.target.value)}
          error={errs.name}
        />
        <SelectField
          label="Trigger (conversion type)"
          value={v.trigger}
          onChange={(e) => set('trigger', e.target.value)}
          options={CONVERSION_TYPES.map((t) => ({ value: t, label: titleCase(t) }))}
          error={errs.trigger}
        />
        <SelectField
          label="Model"
          required
          value={v.model}
          placeholder="Select…"
          onChange={(e) => set('model', e.target.value as RuleFormValues['model'])}
          options={['FIXED', 'PERCENT', 'HYBRID', 'TIERED'].map((t) => ({
            value: t,
            label: titleCase(t),
          }))}
          error={errs.model}
        />
        {needFixed && (
          <TextField
            label="Fixed amount (₹)"
            required
            inputMode="decimal"
            value={v.fixed}
            onChange={(e) => set('fixed', e.target.value)}
            error={errs.fixed}
          />
        )}
        {needPct && (
          <TextField
            label="Percent (%)"
            required
            inputMode="decimal"
            hint="Stored as basis points; 12.5 becomes 1250 bps."
            value={v.percent}
            onChange={(e) => set('percent', e.target.value)}
            error={errs.percent}
          />
        )}
        {v.model === 'TIERED' && (
          <fieldset className="space-y-3 rounded-xl border border-line p-3">
            <legend className="px-1 text-sm font-medium">Tiers</legend>
            <p className="text-xs text-muted">
              Minimum count is the number of qualifying conversions this month, including the
              current one. Each tier needs a fixed amount, a percent, or both. Counts must increase.
            </p>
            {v.tiers.map((t, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                <TextField
                  label={`Tier ${i + 1}: from count`}
                  inputMode="numeric"
                  value={t.minCount}
                  onChange={(e) => setTier(i, { minCount: e.target.value })}
                />
                <TextField
                  label="Fixed ₹"
                  inputMode="decimal"
                  value={t.fixed}
                  onChange={(e) => setTier(i, { fixed: e.target.value })}
                />
                <TextField
                  label="Percent %"
                  inputMode="decimal"
                  value={t.percent}
                  onChange={(e) => setTier(i, { percent: e.target.value })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove tier ${i + 1}`}
                  disabled={v.tiers.length === 1}
                  onClick={() =>
                    set(
                      'tiers',
                      v.tiers.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            {errs.tiers && (
              <p role="alert" className="text-xs text-danger">
                {errs.tiers}
              </p>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={v.tiers.length >= 20}
              onClick={() => set('tiers', [...v.tiers, emptyTier()])}
            >
              Add tier
            </Button>
          </fieldset>
        )}
        <fieldset className="space-y-3 rounded-xl border border-line p-3">
          <legend className="px-1 text-sm font-medium">Scope</legend>
          <SelectField
            label="Applies to"
            value={v.scopeKind}
            onChange={(e) =>
              setV({ ...v, scopeKind: e.target.value as RuleFormValues['scopeKind'], scopeId: '' })
            }
            options={[
              { value: '', label: 'Everything (global)' },
              { value: 'campaignId', label: 'A campaign' },
              { value: 'publisherId', label: 'A publisher' },
              { value: 'productId', label: 'A product (by id)' },
              { value: 'categoryId', label: 'A category (by id)' },
            ]}
          />
          {v.scopeKind === 'campaignId' && (
            <SelectField
              label="Campaign"
              value={v.scopeId}
              placeholder="Select…"
              onChange={(e) => set('scopeId', e.target.value)}
              options={names.campaigns.map((c) => ({ value: c.id, label: c.name }))}
              error={errs.scopeId}
            />
          )}
          {v.scopeKind === 'publisherId' && (
            <SelectField
              label="Publisher"
              value={v.scopeId}
              placeholder="Select…"
              onChange={(e) => set('scopeId', e.target.value)}
              options={names.publishers.map((p) => ({ value: p.id, label: p.displayName }))}
              error={errs.scopeId}
            />
          )}
          {(v.scopeKind === 'productId' || v.scopeKind === 'categoryId') && (
            <TextField
              label="UUID"
              value={v.scopeId}
              onChange={(e) => set('scopeId', e.target.value)}
              error={errs.scopeId}
            />
          )}
          <p className="text-xs text-muted">Only one scope dimension can be set from this form.</p>
        </fieldset>
        <TextField
          label="Max per conversion (₹, optional)"
          inputMode="decimal"
          value={v.maxPer}
          onChange={(e) => set('maxPer', e.target.value)}
          error={errs.maxPer}
        />
        <TextField
          label="Priority (1–10000, lower wins)"
          inputMode="numeric"
          value={v.priority}
          onChange={(e) => set('priority', e.target.value)}
          error={errs.priority}
        />
        <TextField
          label="Effective from"
          type="datetime-local"
          required
          value={v.effectiveFrom}
          onChange={(e) => set('effectiveFrom', e.target.value)}
          error={errs.effectiveFrom}
        />
        <TextField
          label="Effective to (optional)"
          type="datetime-local"
          value={v.effectiveTo}
          onChange={(e) => set('effectiveTo', e.target.value)}
          error={errs.effectiveTo}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Submit proposal
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function AdjustDialog({
  onClose,
  onAck,
}: {
  onClose: () => void;
  onAck: (a: ApprovalAck) => void;
}) {
  const names = useNameLookups();
  const [v, setV] = useState({ publisherId: '', amount: '', bucket: 'PAYABLE', reason: '' });
  const minor = rupeesToMinor(v.amount);
  const amountErr =
    v.amount && (minor === null || minor === 0 || Math.abs(minor) > 1e11)
      ? 'Enter a non-zero signed rupee amount such as -250 or 100.50'
      : undefined;
  const ok =
    !!v.publisherId && minor !== null && minor !== 0 && !amountErr && v.reason.trim().length >= 5;
  const m = useAction(
    () =>
      proposeAdjustment({
        publisherId: v.publisherId,
        amountMinor: minor as number,
        bucket: v.bucket as 'PENDING' | 'PAYABLE',
        reason: v.reason.trim(),
      }),
    [K.rules],
    'Adjustment proposed',
    (a) => {
      onAck(a as ApprovalAck);
      onClose();
    },
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Propose balance adjustment"
      description="Appends a signed ADJUSTMENT ledger entry once another user approves. Needs step-up. No balance-floor check is applied."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) m.mutate(undefined);
        }}
      >
        <SelectField
          label="Publisher"
          value={v.publisherId}
          placeholder="Select…"
          onChange={(e) => setV({ ...v, publisherId: e.target.value })}
          options={names.publishers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
        <TextField
          label="Amount (₹, negative to deduct)"
          inputMode="decimal"
          value={v.amount}
          onChange={(e) => setV({ ...v, amount: e.target.value })}
          error={amountErr}
        />
        <SelectField
          label="Bucket"
          value={v.bucket}
          onChange={(e) => setV({ ...v, bucket: e.target.value })}
          options={[
            { value: 'PAYABLE', label: 'Payable' },
            { value: 'PENDING', label: 'Pending (confirmed, in hold)' },
          ]}
        />
        <TextAreaField
          label="Reason (5–300 characters)"
          maxLength={300}
          value={v.reason}
          onChange={(e) => setV({ ...v, reason: e.target.value })}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!ok} loading={m.isPending}>
            Submit proposal
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EndDialog({ rule, onClose }: { rule: CommissionRule; onClose: () => void }) {
  const [at, setAt] = useState('');
  const iso = at ? new Date(at) : null;
  const bad = !iso || Number.isNaN(iso.getTime()) || iso <= new Date(rule.effectiveFrom);
  const m = useAction(
    () => endRule(rule.id, (iso as Date).toISOString()),
    [K.rules],
    'Rule ended',
    onClose,
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`End rule: ${rule.name}`}
      description="Takes effect immediately without a second approver. Needs step-up. Cannot be undone."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!bad) m.mutate(undefined);
        }}
      >
        <TextField
          label="Ends at"
          type="datetime-local"
          value={at}
          onChange={(e) => setAt(e.target.value)}
          error={
            at && bad
              ? `Must be after the effective start (${formatDate(rule.effectiveFrom)})`
              : undefined
          }
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={bad} loading={m.isPending}>
            End rule
          </Button>
        </div>
      </form>
    </Modal>
  );
}
