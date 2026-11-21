import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useUrlFilters, usePagedQuery } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { createPartner, qk, updatePartner } from './api';
import { mapServerMessages, messagesOf } from './server-errors';
import { ErrorList, FormGrid, useAction } from './ui';
import type { Partner } from './types';

export const PARTNER_TYPES = [
  'LENDER',
  'INSURER',
  'DISTRIBUTOR',
  'LEAD_BUYER',
  'AFFILIATE_NETWORK',
  'SERVICE_PROVIDER',
];
const DEFAULTS = { type: '', status: '', q: '' };

export default function Partners() {
  const f = useUrlFilters(DEFAULTS);
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const q = usePagedQuery<Partner>(qk.partners, '/admin/partners', {
    ...f.values,
    page: f.page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Partners"
        description="Lenders, insurers and other partners. Only approved partners' products can be published."
        actions={
          <Can perm="partners:create">
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" />
              New partner
            </Button>
          </Can>
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SearchBox
          value={f.values.q}
          onChange={(v) => f.set({ q: v })}
          placeholder="Search legal or display name"
          label="Search partners"
        />
        <FilterSelect
          label="Type"
          value={f.values.type}
          onChange={(v) => f.set({ type: v })}
          options={PARTNER_TYPES}
        />
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'SUSPENDED', 'REJECTED', 'ARCHIVED']}
        />
      </div>
      <DataTable<Partner>
        caption="Partners"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => nav(`/admin/partners/${r.id}`)}
        columns={[
          {
            key: 'n',
            header: 'Partner',
            cell: (r) => (
              <Link
                className="font-semibold text-ink hover:underline"
                to={`/admin/partners/${r.id}`}
              >
                {r.displayName}
              </Link>
            ),
          },
          { key: 'l', header: 'Legal name', cell: (r) => r.legalName },
          { key: 't', header: 'Type', cell: (r) => r.type },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'p',
            header: 'Public id',
            cell: (r) => <code className="text-xs">{r.publicId}</code>,
          },
          { key: 'c', header: 'Created', cell: (r) => formatDate(r.createdAt) },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
      {open && (
        <PartnerFormModal
          onClose={() => setOpen(false)}
          onSaved={(p) => nav(`/admin/partners/${p.id}`)}
        />
      )}
    </>
  );
}

export function PartnerFormModal({
  partner,
  onClose,
  onSaved,
}: {
  partner?: Partner;
  onClose: () => void;
  onSaved?: (p: Partner) => void;
}) {
  const [v, setV] = useState({
    legalName: partner?.legalName ?? '',
    displayName: partner?.displayName ?? '',
    type: partner?.type ?? 'LENDER',
    contactName: partner?.contactName ?? '',
    contactEmail: partner?.contactEmail ?? '',
    contactPhone: partner?.contactPhone ?? '',
    coverage: (partner?.coverage ?? []).join(', '),
    internalNotes: partner?.internalNotes ?? '',
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const save = useAction(
    (b: Record<string, unknown>) => (partner ? updatePartner(partner.id, b) : createPartner(b)),
    {
      silent: true,
      invalidate: [qk.partners, ...(partner ? [qk.partner(partner.id)] : [])],
      success: partner ? 'Partner saved' : 'Partner created (draft)',
      onSuccess: (p) => {
        onSaved?.(p as Partner);
        onClose();
      },
    },
  );
  const set = (k: keyof typeof v, x: string) => setV((s) => ({ ...s, [k]: x }));
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.legalName.trim().length < 2) e.legalName = '2 to 200 characters';
    if (v.displayName.trim().length < 2) e.displayName = '2 to 100 characters';
    if (v.contactEmail && !/^\S+@\S+\.\S+$/.test(v.contactEmail)) e.contactEmail = 'Invalid email';
    if (v.contactPhone && !/^\+?[0-9]{8,15}$/.test(v.contactPhone))
      e.contactPhone = '8 to 15 digits, optional leading +';
    const coverage = v.coverage
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (coverage.some((c) => !/^[A-Za-z0-9 _-]{2,40}$/.test(c)))
      e.coverage = 'Each entry 2 to 40 letters, digits, space, _ or -';
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    const body: Record<string, unknown> = {
      legalName: v.legalName.trim(),
      displayName: v.displayName.trim(),
      coverage,
    };
    if (!partner) body.type = v.type;
    for (const k of ['contactName', 'contactEmail', 'contactPhone', 'internalNotes'] as const)
      if (v[k].trim()) body[k] = v[k].trim();
    save.mutate(body, {
      onError: (err) => {
        const m = mapServerMessages(messagesOf(err));
        setErrs(m.fields);
        setGen(m.general);
      },
    });
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={partner ? 'Edit partner' : 'New partner'}
      className="max-h-[90vh] max-w-2xl overflow-y-auto"
    >
      <div className="space-y-4">
        <ErrorList items={gen} />
        <FormGrid>
          <TextField
            label="Legal name"
            required
            value={v.legalName}
            onChange={(e) => set('legalName', e.target.value)}
            error={errs.legalName}
          />
          <TextField
            label="Display name"
            required
            value={v.displayName}
            onChange={(e) => set('displayName', e.target.value)}
            error={errs.displayName}
          />
          <SelectField
            label="Type"
            required
            value={v.type}
            disabled={!!partner}
            onChange={(e) => set('type', e.target.value)}
            options={PARTNER_TYPES.map((t) => ({ value: t, label: t }))}
            hint={partner ? 'Type cannot be changed.' : undefined}
          />
          <TextField
            label="Contact name"
            value={v.contactName}
            onChange={(e) => set('contactName', e.target.value)}
            error={errs.contactName}
          />
          <TextField
            label="Contact email"
            type="email"
            value={v.contactEmail}
            onChange={(e) => set('contactEmail', e.target.value)}
            error={errs.contactEmail}
          />
          <TextField
            label="Contact phone"
            value={v.contactPhone}
            onChange={(e) => set('contactPhone', e.target.value)}
            error={errs.contactPhone}
            placeholder="+911234567890"
          />
        </FormGrid>
        <TextField
          label="Coverage"
          value={v.coverage}
          onChange={(e) => set('coverage', e.target.value)}
          error={errs.coverage}
          hint="Comma-separated state/city codes or IN"
        />
        <TextAreaField
          label="Internal notes"
          rows={3}
          value={v.internalNotes}
          onChange={(e) => set('internalNotes', e.target.value)}
          error={errs.internalNotes}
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
