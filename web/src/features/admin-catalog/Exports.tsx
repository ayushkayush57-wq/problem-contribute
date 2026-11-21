import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { DataTable, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatDate } from '@/lib/formatting';
import { createExport, exportDownloadUrl, listExports, qk } from './api';
import { mapServerMessages, messagesOf } from './server-errors';
import { ErrorList, FormGrid, Note, Section, shortId, toIso, useAction } from './ui';
import type { ExportJob } from './types';

const KINDS: Record<string, { label: string; perm: string; statuses?: string }> = {
  LEADS: { label: 'Leads', perm: 'leads:view_all' },
  COMMISSIONS: { label: 'Commissions', perm: 'commissions:view' },
  PAYOUTS: { label: 'Payouts', perm: 'payouts:view' },
  CONVERSIONS: { label: 'Conversions', perm: 'conversions:view' },
};
const ACTIVE = new Set(['QUEUED', 'RUNNING']);

export default function Exports() {
  const { can } = useAuth();
  const q = useQuery({
    queryKey: qk.exports,
    queryFn: listExports,
    refetchInterval: (s) => (s.state.data?.some((e) => ACTIVE.has(e.status)) ? 3000 : false),
  });
  const allowed = Object.entries(KINDS).filter(([, k]) => can(k.perm));
  const [v, setV] = useState({ kind: '', purpose: '', from: '', to: '', status: '', vertical: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const kind = v.kind || allowed[0]?.[0] || '';
  const create = useAction((b: unknown) => createExport(b), {
    silent: true,
    invalidate: [qk.exports],
    success: 'Export queued',
    onSuccess: () => setV((x) => ({ ...x, purpose: '' })),
  });
  const dl = useAction((id: string) => exportDownloadUrl(id), {
    onSuccess: (r) => {
      window.open(r.url, '_blank', 'noopener,noreferrer');
    },
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!kind) e.kind = 'Choose a kind';
    if (v.purpose.trim().length < 10 || v.purpose.trim().length > 300)
      e.purpose = 'Describe the purpose in 10 to 300 characters';
    if (v.from && v.to && v.to < v.from) e.to = 'End must not be before start';
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    const filters: Record<string, string> = {};
    if (v.from) filters.from = toIso(v.from)!;
    if (v.to) filters.to = toIso(v.to)!;
    if (v.status.trim()) filters.status = v.status.trim().toUpperCase();
    if (kind === 'LEADS' && v.vertical) filters.vertical = v.vertical;
    create.mutate(
      { kind, purpose: v.purpose.trim(), ...(Object.keys(filters).length ? { filters } : {}) },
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
    <>
      <PageHeader
        title="Exports"
        description="Request CSV exports of leads, commissions, payouts and conversions. Products and partners cannot be exported."
      />
      <div className="space-y-5">
        <Can perm="data:export">
          <Section
            title="New export"
            hint="Every export is logged with its purpose. Files expire after 24 hours."
          >
            {allowed.length === 0 ? (
              <Note tone="warn">Your role has no export permission for any supported kind.</Note>
            ) : (
              <div className="space-y-4">
                <ErrorList items={gen} />
                <FormGrid>
                  <SelectField
                    label="Kind"
                    required
                    value={kind}
                    onChange={s('kind')}
                    error={errs.kind}
                    options={allowed.map(([k, m]) => ({ value: k, label: m.label }))}
                  />
                  <TextField
                    label="Status (optional)"
                    value={v.status}
                    onChange={s('status')}
                    error={errs.status}
                    hint="Raw status value of that record type, e.g. PAID"
                  />
                  <TextField
                    label="From (inclusive)"
                    type="date"
                    value={v.from}
                    onChange={s('from')}
                    error={errs.from}
                  />
                  <TextField
                    label="To (exclusive)"
                    type="date"
                    value={v.to}
                    onChange={s('to')}
                    error={errs.to}
                  />
                  {kind === 'LEADS' && (
                    <SelectField
                      label="Vertical"
                      value={v.vertical}
                      onChange={s('vertical')}
                      placeholder="All"
                      options={['LOAN', 'INSURANCE', 'OTHER'].map((x) => ({ value: x, label: x }))}
                    />
                  )}
                </FormGrid>
                <TextAreaField
                  label="Purpose"
                  required
                  rows={2}
                  value={v.purpose}
                  onChange={s('purpose')}
                  error={errs.purpose}
                  hint="Why do you need this data?"
                />
                {kind === 'LEADS' && (
                  <Note>
                    Lead exports mask personal data unless your role can view sensitive data.
                  </Note>
                )}
                <Button loading={create.isPending} onClick={submit}>
                  Request export
                </Button>
              </div>
            )}
          </Section>
        </Can>
        <Section
          title="Your exports"
          hint="Latest 50. Refreshes automatically while an export is running."
        >
          <DataTable<ExportJob>
            caption="Exports"
            rows={q.data}
            loading={q.isPending}
            error={q.error}
            onRetry={() => void q.refetch()}
            rowKey={(r) => r.id}
            columns={[
              { key: 'k', header: 'Kind', cell: (r) => r.kind },
              {
                key: 's',
                header: 'Status',
                cell: (r) => (
                  <>
                    <StatusBadge status={r.status} />
                    {r.error && <span className="block text-xs text-danger">{r.error}</span>}
                  </>
                ),
              },
              {
                key: 'p',
                header: 'Purpose',
                cell: (r) => <span className="line-clamp-2 max-w-xs">{r.purpose}</span>,
              },
              {
                key: 'pii',
                header: 'PII',
                cell: (r) => (r.containsPii ? 'Contains PII' : 'Masked'),
              },
              { key: 'n', header: 'Rows', cell: (r) => r.rowCount ?? '—' },
              { key: 'by', header: 'By', cell: (r) => shortId(r.requestedBy) },
              { key: 'c', header: 'Created', cell: (r) => formatDate(r.createdAt, true) },
              { key: 'e', header: 'Expires', cell: (r) => formatDate(r.expiresAt, true) },
              {
                key: 'd',
                header: '',
                cell: (r) =>
                  r.status === 'COMPLETED' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={dl.isPending && dl.variables === r.id}
                      onClick={() => dl.mutate(r.id)}
                    >
                      <Download className="size-4" />
                      Download
                    </Button>
                  ) : null,
              },
            ]}
          />
        </Section>
      </div>
    </>
  );
}
