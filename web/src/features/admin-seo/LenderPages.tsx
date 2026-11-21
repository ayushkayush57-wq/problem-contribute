import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ExternalLink, Pencil } from 'lucide-react';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { SelectField, Skeleton, TextAreaField, TextField } from '@/components/ui/primitives';
import { ErrorList, Note, useAction } from '@/features/admin-catalog/ui';
import { useUrlFilters } from '@/lib/api/hooks';
import { ApiError } from '@/lib/api/client';
import {
  getLenderProfile,
  listPartnersLite,
  sk,
  updateLenderProfile,
  type LenderProfile,
} from './api';

const SIZE = 20;
const KINDS = ['BANK', 'NBFC', 'FINTECH', 'HFC', 'INSURER', 'OTHER'];

export default function LenderPagesAdmin() {
  const { values, set, page } = useUrlFilters({ q: '', status: 'APPROVED' });
  const params = {
    page,
    pageSize: SIZE,
    ...(values.q ? { q: values.q } : {}),
    ...(values.status ? { status: values.status } : {}),
  };
  const q = useQuery({
    queryKey: [...sk.partners, params],
    queryFn: () => listPartnersLite(params),
    placeholderData: (p) => p,
  });
  const [edit, setEdit] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Lender pages"
        description="Edit the public profile shown at /lenders/<name>: description, licence numbers, customer care and grievance officer. Rates and products come from the catalogue, never from here."
      />
      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-card sm:p-4">
        <SearchBox value={values.q} onChange={(v) => set({ q: v })} placeholder="Search partners" />
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={['APPROVED', 'PENDING_REVIEW', 'DRAFT', 'SUSPENDED']}
        />
      </div>
      <DataTable
        caption="Partners"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'n',
            header: 'Partner',
            cell: (r) => <span className="font-semibold text-ink">{r.displayName}</span>,
          },
          { key: 't', header: 'Type', cell: (r) => r.type },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'a',
            header: '',
            cell: (r) => (
              <Button size="sm" variant="outline" onClick={() => setEdit(r.id)}>
                <Pencil className="size-4" />
                Edit profile
              </Button>
            ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={page}
          pageSize={SIZE}
          total={q.data.total}
          onPage={(n) => set({ page: String(n) })}
        />
      )}
      <Note>
        A lender page appears publicly only when the partner is APPROVED and has at least one
        published product.
      </Note>
      {edit && <Editor id={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function Editor({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: sk.lender(id), queryFn: () => getLenderProfile(id) });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Lender profile" className="max-w-2xl">
      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.isError ? (
        <ErrorList items={[q.error instanceof ApiError ? q.error.message : 'Could not load']} />
      ) : (
        <Form p={q.data} onClose={onClose} />
      )}
    </Modal>
  );
}

function Form({ p, onClose }: { p: LenderProfile; onClose: () => void }) {
  const [v, setV] = useState({
    lenderKind: p.lenderKind ?? '',
    description: p.description ?? '',
    websiteUrl: p.websiteUrl ?? '',
    rbiLicenceNo: p.rbiLicenceNo ?? '',
    irdaiRegNo: p.irdaiRegNo ?? '',
    cities: p.cities.join(', '),
    grievanceOfficerName: p.grievanceOfficerName ?? '',
    grievanceOfficerEmail: p.grievanceOfficerEmail ?? '',
    grievanceOfficerPhone: p.grievanceOfficerPhone ?? '',
    customerCarePhone: p.customerCarePhone ?? '',
    customerCareEmail: p.customerCareEmail ?? '',
    customerCareUrl: p.customerCareUrl ?? '',
  });
  const [gen, setGen] = useState<string[]>([]);
  const f = (k: keyof typeof v) => ({
    value: v[k],
    onChange: (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }),
  });
  const save = useAction((b: unknown) => updateLenderProfile(p.id, b), {
    silent: true,
    invalidate: [sk.lender(p.id)],
    success: 'Profile saved',
    onSuccess: onClose,
  });
  const submit = () => {
    setGen([]);
    const nz = (s: string) => (s.trim() ? s.trim() : undefined);
    const body = {
      ...(v.lenderKind ? { lenderKind: v.lenderKind } : {}),
      description: nz(v.description),
      websiteUrl: nz(v.websiteUrl),
      rbiLicenceNo: nz(v.rbiLicenceNo),
      irdaiRegNo: nz(v.irdaiRegNo),
      cities: v.cities
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      grievanceOfficerName: nz(v.grievanceOfficerName),
      grievanceOfficerEmail: nz(v.grievanceOfficerEmail),
      grievanceOfficerPhone: nz(v.grievanceOfficerPhone),
      customerCarePhone: nz(v.customerCarePhone),
      customerCareEmail: nz(v.customerCareEmail),
      customerCareUrl: nz(v.customerCareUrl),
    };
    save.mutate(JSON.parse(JSON.stringify(body)), {
      onError: (er) =>
        setGen(
          er instanceof ApiError
            ? er.validationMessages.length
              ? er.validationMessages
              : [er.message]
            : ['Could not save'],
        ),
    });
  };
  return (
    <div className="space-y-4">
      <ErrorList items={gen} />
      <p className="text-sm text-muted">
        {p.displayName} · public page <code className="text-xs">/lenders/{p.publicSlugHint}</code>{' '}
        <a
          className="inline-flex items-center gap-1 text-brand underline"
          href={`/lenders/${p.publicSlugHint}`}
          target="_blank"
          rel="noreferrer"
        >
          open <ExternalLink className="size-3" aria-hidden />
        </a>
      </p>
      <SelectField
        label="Kind"
        {...f('lenderKind')}
        placeholder="Not set"
        options={KINDS.map((k) => ({ value: k, label: k }))}
      />
      <TextAreaField label="Description" rows={4} maxLength={2000} {...f('description')} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="Website (https)" {...f('websiteUrl')} />
        <TextField label="Cities served (comma separated)" {...f('cities')} />
        <TextField label="RBI registration no." {...f('rbiLicenceNo')} />
        <TextField label="IRDAI registration no." {...f('irdaiRegNo')} />
        <TextField label="Customer care phone" {...f('customerCarePhone')} />
        <TextField label="Customer care email" type="email" {...f('customerCareEmail')} />
        <TextField label="Customer care page (https)" {...f('customerCareUrl')} />
        <TextField label="Grievance officer name" {...f('grievanceOfficerName')} />
        <TextField label="Grievance officer email" type="email" {...f('grievanceOfficerEmail')} />
        <TextField label="Grievance officer phone" {...f('grievanceOfficerPhone')} />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button loading={save.isPending} onClick={submit}>
          Save
        </Button>
      </div>
    </div>
  );
}
