import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, FilterSelect, PageHeader, Pagination, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate, formatPaise } from '@/lib/formatting';
import type { Recon as ReconT, StatementRow } from '@/features/partner-portal/types';
import { DiffTable } from '@/features/partner-portal/pages/Statements';
import { fetchRecon, fetchStatements, qk, resolveStatement } from '../api';
import { PartnerSelect } from '../ui';

export default function Recon() {
  const qc = useQueryClient();
  const f = useUrlFilters({ partner: '', status: '' });
  const params = { partnerId: f.values.partner || undefined, status: f.values.status || undefined, page: f.page, pageSize: 20 };
  const q = useQuery({ queryKey: qk.statements(params), queryFn: () => fetchStatements(params) });
  const [sel, setSel] = useState<StatementRow | null>(null);
  const detail = useQuery({ queryKey: qk.recon(sel?.id ?? ''), queryFn: () => fetchRecon(sel!.id), enabled: !!sel });
  const [resolve, setResolve] = useState(false);
  const r = useMutation({ mutationFn: (x: { id: string; note: string }) => resolveStatement(x.id, x.note), onSuccess: () => { toast.success('Marked resolved'); setResolve(false); setSel(null); void qc.invalidateQueries({ queryKey: ['ops', 'statements'] }); } });
  const d: ReconT | undefined = detail.data;
  return (
    <>
      <PageHeader title="Reconciliation" breadcrumbs={[{ label: 'Partner operations', to: '/admin/partner-ops' }, { label: 'Reconciliation' }]} description="Partner statements compared line by line with our invoices." />
      <div className="mb-4 flex flex-wrap gap-3"><PartnerSelect value={f.values.partner} onChange={(v) => f.set({ partner: v })} /><FilterSelect label="Status" value={f.values.status} onChange={(v) => f.set({ status: v })} options={['UPLOADED', 'MATCHED', 'MISMATCHED', 'RESOLVED']} /></div>
      <DataTable<StatementRow> caption="Partner statements" rows={q.data?.items} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} rowKey={(x) => x.id} onRowClick={setSel}
        columns={[
          { key: 'p', header: 'Partner', cell: (x) => x.partner ?? '—' },
          { key: 'per', header: 'Period', cell: (x) => x.period },
          { key: 's', header: 'Status', cell: (x) => <StatusBadge status={x.reconStatus} /> },
          { key: 'd', header: 'Differences', cell: (x) => x.diffCount ?? '—', align: 'right' },
          { key: 'n', header: 'Net difference', cell: (x) => x.netDiffMinor ? formatPaise(x.netDiffMinor) : '—', align: 'right' },
          { key: 'at', header: 'Uploaded', cell: (x) => formatDate(x.createdAt, true) },
        ]} />
      {q.data && <Pagination page={f.page} pageSize={20} total={q.data.total} onPage={(p) => f.set({ page: String(p) })} />}
      <Modal open={!!sel} onOpenChange={(o) => !o && setSel(null)} title="Statement reconciliation" side>
        {detail.isPending ? <p role="status" className="text-sm text-muted">Loading…</p> : d ? (
          <div className="space-y-4"><DiffTable r={d} />
            <Can perm="partners:portal_manage">{d.reconStatus === 'MISMATCHED' && <Button onClick={() => setResolve(true)}>Mark resolved</Button>}</Can></div>) : <p className="text-sm text-danger">Could not load.</p>}
      </Modal>
      <ConfirmDialog open={resolve} onOpenChange={setResolve} title="Resolve differences?" confirmLabel="Mark resolved" loading={r.isPending} reason={{ label: 'How was it settled?', min: 5, max: 500 }} onConfirm={(note) => sel && note && r.mutate({ id: sel.id, note })} />
    </>
  );
}
