import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, FilterSelect, PageHeader, Pagination, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatPaise } from '@/lib/formatting';
import type { Invoice } from '@/features/partner-portal/types';
import { InvoiceLines } from '@/features/partner-portal/pages/Invoices';
import { fetchPartners, fetchInvoices, generateInvoice, moveInvoice, qk, requestIssue } from '../api';
import { PartnerSelect } from '../ui';

const PERM = 'partners:portal_manage';
const thisMonth = () => new Date().toISOString().slice(0, 7);

export default function Invoices() {
  const qc = useQueryClient();
  const f = useUrlFilters({ partner: '', status: '' });
  const params = { partnerId: f.values.partner || undefined, status: f.values.status || undefined, page: f.page, pageSize: 20 };
  const q = useQuery({ queryKey: qk.invoices(params), queryFn: () => fetchInvoices(params) });
  const partners = useQuery({ queryKey: qk.partners, queryFn: fetchPartners });
  const [gen, setGen] = useState(false);
  const [gp, setGp] = useState('');
  const [period, setPeriod] = useState(thisMonth());
  const [sel, setSel] = useState<Invoice | null>(null);
  const [act, setAct] = useState<'issue' | 'PAID' | 'VOID' | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['ops', 'invoices'] });
  const g = useMutation({ mutationFn: () => generateInvoice({ partnerId: gp, period }), onSuccess: (r) => { toast.success('Draft generated'); setWarnings(r.warnings); setGen(false); void refresh(); } });
  const issue = useMutation({ mutationFn: (id: string) => requestIssue(id), onSuccess: () => { toast.success('Issue requested. A different approver must approve it under Approvals.'); setAct(null); setSel(null); void refresh(); } });
  const move = useMutation({ mutationFn: (x: { id: string; to: 'PAID' | 'VOID' }) => moveInvoice(x.id, x.to), onSuccess: () => { toast.success('Invoice updated'); setAct(null); setSel(null); void refresh(); } });
  const okPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
  return (
    <>
      <PageHeader title="Partner invoices" breadcrumbs={[{ label: 'Partner operations', to: '/admin/partner-ops' }, { label: 'Invoices' }]} description="Drafts are computed from confirmed outcomes using the billing terms in the partner contract. Issuing needs a second approver (maker-checker)."
        actions={<Can perm={PERM}><Button onClick={() => setGen(true)}>Generate draft</Button></Can>} />
      {warnings.length > 0 && <Card className="mb-4 p-4 text-sm" role="status"><p className="font-semibold">Generated with {warnings.length} exclusion(s)</p><ul className="mt-1 list-disc pl-5 text-muted">{warnings.slice(0, 10).map((w) => <li key={w}>{w}</li>)}</ul></Card>}
      <div className="mb-4 flex flex-wrap gap-3"><PartnerSelect value={f.values.partner} onChange={(v) => f.set({ partner: v })} /><FilterSelect label="Status" value={f.values.status} onChange={(v) => f.set({ status: v })} options={['DRAFT', 'ISSUED', 'PAID', 'DISPUTED', 'VOID']} /></div>
      <DataTable<Invoice> caption="Invoices" rows={q.data?.items} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} rowKey={(r) => r.id} onRowClick={setSel}
        columns={[
          { key: 'p', header: 'Partner', cell: (r) => r.partner ?? '—' },
          { key: 'per', header: 'Period', cell: (r) => r.period },
          { key: 'l', header: 'Lines', cell: (r) => r.lineCount, align: 'right' },
          { key: 't', header: 'Total (incl. GST)', cell: (r) => formatPaise(r.totalMinor), align: 'right' },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
        ]} />
      {q.data && <Pagination page={f.page} pageSize={20} total={q.data.total} onPage={(p) => f.set({ page: String(p) })} />}
      <p className="mt-4 text-xs text-muted">Approve issue requests on the <Link className="text-brand underline" to="/admin/approvals">Approvals</Link> page.</p>
      <Modal open={gen} onOpenChange={setGen} title="Generate invoice draft" description="Replaces an existing draft for the same month. Issued invoices are never regenerated.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (gp && okPeriod && !g.isPending) g.mutate(); }}>
          <SelectField label="Partner" required value={gp} onChange={(e) => setGp(e.target.value)} placeholder="Choose…" options={(partners.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
          <TextField label="Billing month (YYYY-MM)" required value={period} error={okPeriod ? undefined : 'Use YYYY-MM'} onChange={(e) => setPeriod(e.target.value)} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setGen(false)}>Cancel</Button><Button type="submit" loading={g.isPending} disabled={!gp || !okPeriod}>Generate</Button></div>
        </form>
      </Modal>
      <Modal open={!!sel} onOpenChange={(o) => !o && setSel(null)} title={sel ? `${sel.partner ?? ''} · ${sel.period}` : 'Invoice'} side>
        {sel && (<>
          <InvoiceLines id={sel.id} printPath={`/admin/partner-ops/invoices/${sel.id}/print`} />
          <Can perm={PERM}><div className="mt-4 flex flex-wrap gap-2">
            {sel.status === 'DRAFT' && <Button onClick={() => setAct('issue')}>Request issue</Button>}
            {sel.status === 'ISSUED' && <Button onClick={() => setAct('PAID')}>Mark paid</Button>}
            {(sel.status === 'DRAFT' || sel.status === 'ISSUED') && <Button variant="danger" onClick={() => setAct('VOID')}>Void</Button>}
          </div></Can></>)}
      </Modal>
      <ConfirmDialog open={act === 'issue'} onOpenChange={(o) => !o && setAct(null)} title="Request to issue this invoice?" confirmLabel="Request issue" loading={issue.isPending} body="Creates an approval request. You cannot approve your own request." onConfirm={() => sel && issue.mutate(sel.id)} />
      <ConfirmDialog open={act === 'PAID' || act === 'VOID'} onOpenChange={(o) => !o && setAct(null)} title={act === 'VOID' ? 'Void this invoice?' : 'Mark as paid?'} danger={act === 'VOID'} confirmLabel={act === 'VOID' ? 'Void' : 'Mark paid'} loading={move.isPending} onConfirm={() => sel && (act === 'PAID' || act === 'VOID') && move.mutate({ id: sel.id, to: act })} />
    </>
  );
}
