import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DetailGrid, Field, PageHeader, StatusBadge } from '@/components/admin/kit';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate } from '@/lib/formatting';
import {
  activateIntegration,
  addContract,
  deactivateIntegration,
  getPartner,
  partnerAction,
  putIntegration,
  putOffer,
  qk,
} from './api';
import { InsurerStatsSection, LenderProfileSection } from './LenderProfile';
import { PartnerFormModal } from './Partners';
import { mapServerMessages, messagesOf } from './server-errors';
import { ErrorList, FormGrid, Note, Section, toIso, useAction } from './ui';
import type { Integration, IntegrationMode, PartnerDetail as PD } from './types';

type Act = 'submit-review' | 'approve' | 'reject' | 'suspend' | 'reinstate' | 'archive';
const ACTIONS: Record<
  string,
  { act: Act; label: string; perm: string; reason?: boolean; danger?: boolean; body?: string }[]
> = {
  DRAFT: [
    {
      act: 'submit-review',
      label: 'Submit for review',
      perm: 'partners:edit',
      body: 'Requires a contact email, coverage and at least one contract.',
    },
    { act: 'archive', label: 'Archive', perm: 'partners:suspend', danger: true },
  ],
  PENDING_REVIEW: [
    {
      act: 'approve',
      label: 'Approve',
      perm: 'partners:approve',
      body: 'The person who submitted cannot approve their own partner.',
    },
    { act: 'reject', label: 'Reject', perm: 'partners:approve', reason: true, danger: true },
  ],
  APPROVED: [
    {
      act: 'suspend',
      label: 'Suspend',
      perm: 'partners:suspend',
      reason: true,
      danger: true,
      body: "Suspending disables all this partner's integrations and hides its products from the public catalog.",
    },
    { act: 'archive', label: 'Archive', perm: 'partners:suspend', danger: true },
  ],
  SUSPENDED: [
    { act: 'reinstate', label: 'Reinstate', perm: 'partners:approve' },
    { act: 'archive', label: 'Archive', perm: 'partners:suspend', danger: true },
  ],
  REJECTED: [{ act: 'archive', label: 'Archive', perm: 'partners:suspend', danger: true }],
};

export default function PartnerDetail() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: qk.partner(id), queryFn: () => getPartner(id) });
  if (q.isPending) return <PageSpinner />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <Body p={q.data} />;
}

function Body({ p }: { p: PD }) {
  const [edit, setEdit] = useState(false);
  const [pending, setPending] = useState<(typeof ACTIONS)[string][number] | null>(null);
  const [err, setErr] = useState<string[]>([]);
  const inv = [qk.partner(p.id), qk.partners];
  const act = useAction(
    (v: { act: Act; reason?: string }) =>
      partnerAction(p.id, v.act, v.reason ? { reason: v.reason } : undefined),
    {
      invalidate: inv,
      silent: true,
      success: 'Partner updated',
      onSuccess: () => {
        setPending(null);
        setErr([]);
      },
    },
  );
  const run = (a: (typeof ACTIONS)[string][number], reason?: string) =>
    act.mutate({ act: a.act, reason }, { onError: (e) => setErr(messagesOf(e)) });
  const actions = ACTIONS[p.status] ?? [];
  return (
    <>
      <PageHeader
        title={p.displayName}
        breadcrumbs={[{ label: 'Partners', to: '/admin/partners' }, { label: p.displayName }]}
        description={`${p.type} · ${p.publicId}`}
        actions={
          <>
            {p.status !== 'ARCHIVED' && (
              <Can perm="partners:edit">
                <Button variant="outline" onClick={() => setEdit(true)}>
                  Edit profile
                </Button>
              </Can>
            )}
          </>
        }
      />
      <div className="space-y-5">
        <Section title="Profile and status">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status} />
            {p.statusReason && <span className="text-sm text-muted">Reason: {p.statusReason}</span>}
          </div>
          <DetailGrid>
            <Field label="Legal name">{p.legalName}</Field>
            <Field label="Contact">{p.contactName}</Field>
            <Field label="Email">{p.contactEmail}</Field>
            <Field label="Phone">{p.contactPhone}</Field>
            <Field label="Coverage">{p.coverage.join(', ') || '—'}</Field>
            <Field label="Approved">{formatDate(p.approvedAt, true)}</Field>
            <Field label="Internal notes">{p.internalNotes}</Field>
          </DetailGrid>
          <div className="mt-4 flex flex-wrap gap-2">
            {actions.map((a) => (
              <Can key={a.act} perm={a.perm}>
                <Button
                  size="sm"
                  variant={a.danger ? 'danger' : 'primary'}
                  onClick={() => {
                    setErr([]);
                    setPending(a);
                  }}
                >
                  {a.label}
                </Button>
              </Can>
            ))}
          </div>
          {p.status === 'ARCHIVED' && (
            <div className="mt-3">
              <Note>Archived partners are read-only.</Note>
            </div>
          )}
          <div className="mt-3">
            <Note>
              Approve, reject, suspend, reinstate and archive ask for step-up (TOTP). There is no
              route back to Draft from Rejected.
            </Note>
          </div>
        </Section>
        <LenderProfileSection p={p} />
        {(p.type === 'INSURER' || p.type === 'DISTRIBUTOR') && <InsurerStatsSection p={p} />}
        <ContractsSection p={p} />
        <IntegrationsSection p={p} />
        <OffersSection p={p} />
        <Section title="Audit history">
          <Note>
            Not available: the API has no partner audit endpoint in this scope. Use the global audit
            log.
          </Note>
        </Section>
      </div>
      {edit && <PartnerFormModal partner={p} onClose={() => setEdit(false)} />}
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title={pending?.label ?? ''}
        danger={pending?.danger}
        confirmLabel={pending?.label}
        loading={act.isPending}
        body={
          <div className="space-y-2">
            {pending?.body && <p>{pending.body}</p>}
            <ErrorList items={err} />
          </div>
        }
        reason={
          pending?.reason ? { label: 'Reason (shown on the partner)', min: 5, max: 500 } : undefined
        }
        onConfirm={(r) => pending && run(pending, r)}
      />
    </>
  );
}

function ContractsSection({ p }: { p: PD }) {
  const [open, setOpen] = useState(false);
  return (
    <Section
      title="Contracts"
      hint="The API only lists contracts here; they cannot be edited or deleted."
      actions={
        p.status !== 'ARCHIVED' && (
          <Can perm="partners:edit">
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
              Add contract
            </Button>
          </Can>
        )
      }
    >
      {p.contracts.length === 0 ? (
        <p className="text-sm text-muted">No contracts. At least one is needed before review.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {p.contracts.map((c) => (
            <li key={c.id} className="py-2">
              <b>{c.reference}</b> · {formatDate(c.effectiveFrom)} to{' '}
              {c.effectiveTo ? formatDate(c.effectiveTo) : 'open-ended'}
              {c.documentRef && <> · doc {c.documentRef}</>}
              {c.terms && Object.keys(c.terms).length > 0 && (
                <pre className="mt-1 overflow-x-auto rounded bg-surface-blue/60 p-2 text-xs">
                  {JSON.stringify(c.terms, null, 2)}
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && <ContractModal id={p.id} onClose={() => setOpen(false)} />}
    </Section>
  );
}
function ContractModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [v, setV] = useState({
    reference: '',
    effectiveFrom: '',
    effectiveTo: '',
    documentRef: '',
    terms: '',
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const save = useAction((b: unknown) => addContract(id, b), {
    silent: true,
    invalidate: [qk.partner(id)],
    success: 'Contract added',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.reference.trim().length < 2) e.reference = '2 to 80 characters';
    if (!v.effectiveFrom) e.effectiveFrom = 'Required';
    if (v.effectiveFrom && v.effectiveTo && v.effectiveTo <= v.effectiveFrom)
      e.effectiveTo = 'Must be after the start date';
    let terms: unknown;
    if (v.terms.trim()) {
      try {
        terms = JSON.parse(v.terms);
        if (typeof terms !== 'object' || Array.isArray(terms) || !terms) throw new Error();
      } catch {
        e.terms = 'Must be a JSON object';
      }
    }
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    save.mutate(
      {
        reference: v.reference.trim(),
        effectiveFrom: toIso(v.effectiveFrom),
        ...(v.effectiveTo ? { effectiveTo: toIso(v.effectiveTo) } : {}),
        ...(v.documentRef.trim() ? { documentRef: v.documentRef.trim() } : {}),
        ...(terms ? { terms } : {}),
      },
      {
        onError: (er) => {
          const m = mapServerMessages(messagesOf(er));
          setErrs(m.fields);
          setGen(m.general);
        },
      },
    );
  };
  const s = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Add contract">
      <div className="space-y-4">
        <ErrorList items={gen} />
        <TextField
          label="Reference"
          required
          value={v.reference}
          onChange={s('reference')}
          error={errs.reference}
          hint="Unique per partner"
        />
        <FormGrid>
          <TextField
            label="Effective from"
            type="date"
            required
            value={v.effectiveFrom}
            onChange={s('effectiveFrom')}
            error={errs.effectiveFrom}
          />
          <TextField
            label="Effective to"
            type="date"
            value={v.effectiveTo}
            onChange={s('effectiveTo')}
            error={errs.effectiveTo}
          />
        </FormGrid>
        <TextField
          label="Document reference"
          value={v.documentRef}
          onChange={s('documentRef')}
          error={errs.documentRef}
        />
        <TextAreaField
          label="Terms (JSON object)"
          rows={4}
          value={v.terms}
          onChange={s('terms')}
          error={errs.terms}
          hint='e.g. {"dailyLeadCap": 100}'
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Add
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function IntegrationsSection({ p }: { p: PD }) {
  const [modal, setModal] = useState<{ kind: string; i?: Integration } | null>(null);
  const inv = [qk.partner(p.id)];
  const toggle = useAction<{ i: Integration; on: boolean }, unknown>(
    (v) => (v.on ? activateIntegration(p.id, v.i.kind) : deactivateIntegration(p.id, v.i.kind)),
    { invalidate: inv, success: 'Integration updated' },
  );
  const { can } = useAuth();
  return (
    <Section
      title="Integrations"
      hint="Secrets are write-only and never displayed. Saving an integration always turns it off; activate it again afterwards."
      actions={
        <Can perm="credentials:manage">
          <Button size="sm" variant="outline" onClick={() => setModal({ kind: '' })}>
            Add integration
          </Button>
        </Can>
      }
    >
      {p.integrations.length === 0 ? (
        <p className="text-sm text-muted">No integrations configured.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {p.integrations.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <b>{i.kind}</b> · adapter {i.adapter} ·{' '}
                <Badge tone={i.mode === 'LIVE' ? 'danger' : 'neutral'}>{i.mode}</Badge>{' '}
                <Badge tone={i.enabled ? 'success' : 'neutral'}>
                  {i.enabled ? 'Active' : 'Inactive'}
                </Badge>
                {i.activatedAt && (
                  <span className="ml-2 text-xs text-muted">
                    since {formatDate(i.activatedAt, true)}
                  </span>
                )}
              </span>
              <span className="flex gap-2">
                <Can perm="credentials:manage">
                  <Button size="sm" variant="ghost" onClick={() => setModal({ kind: i.kind, i })}>
                    Reconfigure
                  </Button>
                </Can>
                <Can perm="integrations:activate">
                  <Button
                    size="sm"
                    variant="outline"
                    loading={toggle.isPending}
                    disabled={i.mode === 'LIVE' && !i.enabled && !can('integrations:activate_live')}
                    title={
                      i.mode === 'LIVE' && !can('integrations:activate_live')
                        ? 'Needs integrations:activate_live'
                        : undefined
                    }
                    onClick={() => toggle.mutate({ i, on: !i.enabled })}
                  >
                    {i.enabled ? 'Deactivate' : 'Activate'}
                  </Button>
                </Can>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3">
        <Note>
          Activating a LIVE integration also needs the "activate live" permission. Whether a secret
          reference is set cannot be read back; activation fails if a LIVE integration has none.
        </Note>
      </div>
      {modal && <IntegrationModal pid={p.id} initial={modal} onClose={() => setModal(null)} />}
    </Section>
  );
}
function IntegrationModal({
  pid,
  initial,
  onClose,
}: {
  pid: string;
  initial: { kind: string; i?: Integration };
  onClose: () => void;
}) {
  const i = initial.i;
  const [v, setV] = useState({
    kind: initial.kind,
    adapter: i?.adapter ?? '',
    mode: (i?.mode ?? 'SANDBOX') as IntegrationMode,
    config: i?.config && Object.keys(i.config).length ? JSON.stringify(i.config, null, 2) : '',
    secretRef: '',
    webhookSecret: '',
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const save = useAction((b: unknown) => putIntegration(pid, v.kind.trim().toUpperCase(), b), {
    silent: true,
    invalidate: [qk.partner(pid)],
    success: 'Integration saved (inactive until activated)',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!/^[A-Za-z][A-Za-z0-9_]{1,40}$/.test(v.kind.trim()))
      e.kind = 'Letters, digits, underscore. Conventional: LEAD_SUBMISSION, QUOTE, POSTBACK';
    if (!/^[a-z][a-z0-9_-]{1,40}$/.test(v.adapter))
      e.adapter = 'Lowercase letters, digits, - or _ (2 to 41)';
    if (v.secretRef && !/^[A-Za-z0-9/_.:-]{3,200}$/.test(v.secretRef))
      e.secretRef = '3 to 200 chars: letters, digits, / _ . : -';
    if (v.webhookSecret && (v.webhookSecret.length < 24 || v.webhookSecret.length > 200))
      e.webhookSecret = '24 to 200 characters';
    let config: unknown;
    if (v.config.trim()) {
      try {
        config = JSON.parse(v.config);
        if (typeof config !== 'object' || Array.isArray(config) || !config) throw new Error();
      } catch {
        e.config = 'Must be a JSON object (non-secret settings only)';
      }
    }
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    save.mutate(
      {
        adapter: v.adapter,
        mode: v.mode,
        ...(config ? { config } : {}),
        ...(v.secretRef ? { secretRef: v.secretRef } : {}),
        ...(v.webhookSecret ? { webhookSecret: v.webhookSecret } : {}),
      },
      {
        onError: (er) => {
          const m = mapServerMessages(messagesOf(er));
          setErrs(m.fields);
          setGen(m.general);
        },
      },
    );
  };
  const s = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={i ? `Reconfigure ${i.kind}` : 'Add integration'}
      className="max-h-[90vh] overflow-y-auto"
    >
      <div className="space-y-4">
        <ErrorList items={gen} />
        {i && (
          <Note tone="warn">
            Secrets are never shown. Leave secret fields blank only if you intend to clear them:
            every save overwrites the integration and deactivates it.
          </Note>
        )}
        <FormGrid>
          <TextField
            label="Kind"
            required
            value={v.kind}
            readOnly={!!i}
            onChange={s('kind')}
            error={errs.kind}
          />
          <TextField
            label="Adapter"
            required
            value={v.adapter}
            onChange={s('adapter')}
            error={errs.adapter}
            hint="Adapter name known to the backend"
          />
        </FormGrid>
        <SelectField
          label="Mode"
          required
          value={v.mode}
          onChange={s('mode')}
          options={['SIMULATOR', 'SANDBOX', 'LIVE'].map((m) => ({ value: m, label: m }))}
          hint="Simulator is rejected in production."
        />
        <TextAreaField
          label="Config (JSON, non-secret)"
          rows={3}
          value={v.config}
          onChange={s('config')}
          error={errs.config}
        />
        <TextField
          label="Secret reference"
          type="password"
          autoComplete="off"
          value={v.secretRef}
          onChange={s('secretRef')}
          error={errs.secretRef}
          hint="Pointer into the secrets manager. Write-only."
        />
        <TextField
          label="Webhook secret"
          type="password"
          autoComplete="new-password"
          value={v.webhookSecret}
          onChange={s('webhookSecret')}
          error={errs.webhookSecret}
          hint="24 to 200 characters. Write-only."
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function OffersSection({ p }: { p: PD }) {
  const [m, setM] = useState(false);
  return (
    <Section
      title="Product offers"
      hint="Which products this partner has approved for lead routing."
      actions={
        <Can perm="partners:edit">
          <Button size="sm" variant="outline" onClick={() => setM(true)}>
            Set offer
          </Button>
        </Can>
      }
    >
      {p.offers.length === 0 ? (
        <p className="text-sm text-muted">No product offers.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {p.offers.map((o) => (
            <li key={o.id} className="py-2">
              <b>{o.product.name}</b> <span className="text-xs text-muted">({o.product.slug})</span>{' '}
              ·{' '}
              <Badge tone={o.approved ? 'success' : 'neutral'}>
                {o.approved ? 'Approved' : 'Not approved'}
              </Badge>{' '}
              · daily cap {o.dailyCap ?? 'none'}
            </li>
          ))}
        </ul>
      )}
      {m && <OfferModal p={p} onClose={() => setM(false)} />}
    </Section>
  );
}
function OfferModal({ p, onClose }: { p: PD; onClose: () => void }) {
  const { can } = useAuth();
  const [v, setV] = useState({ productId: '', approved: false, dailyCap: '', terms: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const save = useAction((b: unknown) => putOffer(p.id, v.productId.trim(), b), {
    silent: true,
    invalidate: [qk.partner(p.id)],
    success: 'Offer saved',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!/^[0-9a-f-]{36}$/i.test(v.productId.trim()))
      e.productId = 'Enter the product id (UUID) from the product page URL';
    const cap = v.dailyCap.trim() ? Number(v.dailyCap) : undefined;
    if (cap !== undefined && (!Number.isInteger(cap) || cap < 1 || cap > 1_000_000))
      e.dailyCap = '1 to 1,000,000';
    let terms: unknown;
    if (v.terms.trim()) {
      try {
        terms = JSON.parse(v.terms);
      } catch {
        e.terms = 'Must be JSON';
      }
    }
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    save.mutate(
      { approved: v.approved, ...(cap ? { dailyCap: cap } : {}), ...(terms ? { terms } : {}) },
      {
        onError: (er) => {
          const mm = mapServerMessages(messagesOf(er));
          setErrs(mm.fields);
          setGen(mm.general);
        },
      },
    );
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Set product offer">
      <div className="space-y-4">
        <ErrorList items={gen} />
        <Note>
          Saving overwrites the daily cap and terms; omitted values are cleared. Approving needs the
          partner-approve permission and an approved partner. The API has no way to withdraw other
          than saving as not approved.
        </Note>
        <TextField
          label="Product id"
          required
          value={v.productId}
          onChange={(e) => setV({ ...v, productId: e.target.value })}
          error={errs.productId}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={v.approved}
            disabled={!can('partners:approve')}
            onChange={(e) => setV({ ...v, approved: e.target.checked })}
          />
          Approved{!can('partners:approve') && ' (needs partners:approve)'}
        </label>
        <TextField
          label="Daily cap"
          inputMode="numeric"
          value={v.dailyCap}
          onChange={(e) => setV({ ...v, dailyCap: e.target.value })}
          error={errs.dailyCap}
        />
        <TextAreaField
          label="Terms (JSON)"
          rows={3}
          value={v.terms}
          onChange={(e) => setV({ ...v, terms: e.target.value })}
          error={errs.terms}
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}
