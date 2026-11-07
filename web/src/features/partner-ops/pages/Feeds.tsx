import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, FilterSelect, PageHeader, Pagination, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import type { FeedRun } from '@/features/partner-portal/types';
import { FeedResult } from '@/features/partner-portal/pages/Feeds';
import { applyFeed, fetchFeeds, qk, rejectFeed } from '../api';
import { PartnerSelect } from '../ui';

export default function Feeds() {
  const qc = useQueryClient();
  const f = useUrlFilters({ partner: '', decision: '' });
  const params = { partnerId: f.values.partner || undefined, page: f.page, pageSize: 20 };
  const q = useQuery({ queryKey: qk.feeds(params), queryFn: () => fetchFeeds(params) });
  const [sel, setSel] = useState<FeedRun | null>(null);
  const [apply, setApply] = useState(false);
  const [reject, setReject] = useState(false);
  const done = () => { setApply(false); setReject(false); setSel(null); void qc.invalidateQueries({ queryKey: ['ops', 'feeds'] }); };
  const a = useMutation({ mutationFn: (id: string) => applyFeed(id), onSuccess: (r) => { toast.success(`${r.slabsCreated} DRAFT slab(s) created for catalogue review`); done(); } });
  const r = useMutation({ mutationFn: (x: { id: string; note: string }) => rejectFeed(x.id, x.note), onSuccess: () => { toast.success('Run rejected'); done(); } });
  const rows = f.values.decision ? q.data?.items.filter((x) => x.decision === f.values.decision) : q.data?.items;
  return (
    <>
      <PageHeader title="Partner rate feeds" breadcrumbs={[{ label: 'Partner operations', to: '/admin/partner-ops' }, { label: 'Rate feeds' }]} description="Uploads are validated against the partner's own products. Applying a run creates DRAFT rate slabs only; they still follow the normal catalogue review and publish steps." />
      <div className="mb-4 flex flex-wrap gap-3">
        <PartnerSelect value={f.values.partner} onChange={(v) => f.set({ partner: v })} />
        <FilterSelect label="Decision" value={f.values.decision} onChange={(v) => f.set({ decision: v })} options={['PENDING', 'APPLIED', 'REJECTED']} />
      </div>
      <DataTable<FeedRun> caption="Rate feed runs" rows={rows} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} rowKey={(x) => x.id} onRowClick={setSel}
        columns={[
          { key: 'p', header: 'Partner', cell: (x) => x.partner ?? '—' },
          { key: 'at', header: 'Uploaded', cell: (x) => formatDate(x.createdAt, true) },
          { key: 'st', header: 'Validation', cell: (x) => <StatusBadge status={x.status} /> },
          { key: 'ok', header: 'Valid', cell: (x) => x.rowsOk, align: 'right' },
          { key: 'bad', header: 'Errors', cell: (x) => x.rowsFailed, align: 'right' },
          { key: 'd', header: 'Decision', cell: (x) => <StatusBadge status={x.decision} /> },
        ]} />
      {q.data && <Pagination page={f.page} pageSize={20} total={q.data.total} onPage={(p) => f.set({ page: String(p) })} />}
      <Modal open={!!sel} onOpenChange={(o) => !o && setSel(null)} title="Feed run" side>
        {sel && (
          <div className="space-y-4">
            <FeedResult run={sel} />
            <Can perm="feeds:manage">
              {sel.decision === 'PENDING' && sel.rowsOk > 0 && <div className="flex gap-2"><Button onClick={() => setApply(true)}>Apply as DRAFT slabs</Button><Button variant="danger" onClick={() => setReject(true)}>Reject run</Button></div>}
              {sel.decision === 'PENDING' && sel.rowsOk === 0 && <Button variant="danger" onClick={() => setReject(true)}>Reject run</Button>}
            </Can>
          </div>)}
      </Modal>
      <ConfirmDialog open={apply} onOpenChange={setApply} title="Apply this run?" confirmLabel="Create DRAFT slabs" loading={a.isPending} body={`Creates ${sel?.rowsOk ?? 0} DRAFT rate slab(s). Rows with errors are skipped. Needs a fresh authenticator code.`} onConfirm={() => sel && a.mutate(sel.id)} />
      <ConfirmDialog open={reject} onOpenChange={setReject} title="Reject this run?" danger confirmLabel="Reject" loading={r.isPending} reason={{ label: 'Reason shown to the partner', min: 5, max: 500 }} onConfirm={(note) => sel && note && r.mutate({ id: sel.id, note })} />
    </>
  );
}
