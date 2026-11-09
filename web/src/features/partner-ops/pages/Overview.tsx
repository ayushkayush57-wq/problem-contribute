import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { DataTable, PageHeader } from '@/components/admin/kit';
import { fetchPartners, fetchSla, qk, saveSla, type OpsPartner, type SlaPolicy } from '../api';

const toNum = (v: string): number | null => (v.trim() === '' ? null : Number(v));
const bad = (v: string, max: number) => v.trim() !== '' && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= max);

function SlaEditor({ partner, onClose }: { partner: OpsPartner; onClose: () => void }) {
  const qc = useQueryClient();
  const cur = useQuery({ queryKey: qk.sla(partner.id), queryFn: () => fetchSla(partner.id) });
  const [v, setV] = useState<Record<keyof SlaPolicy, string> | null>(null);
  const form = v ?? { firstResponseHours: String(cur.data?.firstResponseHours ?? ''), decisionHours: String(cur.data?.decisionHours ?? ''), dailyLeadCap: String(cur.data?.dailyLeadCap ?? ''), monthlyLeadCap: String(cur.data?.monthlyLeadCap ?? '') };
  const set = (k: keyof SlaPolicy, val: string) => setV({ ...form, [k]: val });
  const invalid = bad(form.firstResponseHours, 720) || bad(form.decisionHours, 2160) || bad(form.dailyLeadCap, 1_000_000) || bad(form.monthlyLeadCap, 10_000_000);
  const m = useMutation({
    mutationFn: () => saveSla(partner.id, { firstResponseHours: toNum(form.firstResponseHours), decisionHours: toNum(form.decisionHours), dailyLeadCap: toNum(form.dailyLeadCap), monthlyLeadCap: toNum(form.monthlyLeadCap) }),
    onSuccess: () => { toast.success('SLA policy saved'); void qc.invalidateQueries({ queryKey: qk.partners }); void qc.invalidateQueries({ queryKey: qk.sla(partner.id) }); onClose(); },
  });
  if (cur.isPending) return <p role="status" className="text-sm text-muted">Loading…</p>;
  return (
    <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!invalid && !m.isPending) m.mutate(); }}>
      <TextField label="First response (hours)" inputMode="numeric" value={form.firstResponseHours} error={bad(form.firstResponseHours, 720) ? '1 to 720' : undefined} onChange={(e) => set('firstResponseHours', e.target.value)} hint="Blank = no timer" />
      <TextField label="Decision (hours)" inputMode="numeric" value={form.decisionHours} error={bad(form.decisionHours, 2160) ? '1 to 2160' : undefined} onChange={(e) => set('decisionHours', e.target.value)} />
      <TextField label="Daily lead cap" inputMode="numeric" value={form.dailyLeadCap} error={bad(form.dailyLeadCap, 1_000_000) ? 'Whole number' : undefined} onChange={(e) => set('dailyLeadCap', e.target.value)} />
      <TextField label="Monthly lead cap" inputMode="numeric" value={form.monthlyLeadCap} error={bad(form.monthlyLeadCap, 10_000_000) ? 'Whole number' : undefined} onChange={(e) => set('monthlyLeadCap', e.target.value)} />
      <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={m.isPending} disabled={invalid}>Save policy</Button></div>
    </form>
  );
}

export default function Overview() {
  const q = useQuery({ queryKey: qk.partners, queryFn: fetchPartners });
  const [edit, setEdit] = useState<OpsPartner | null>(null);
  return (
    <>
      <PageHeader title="Partner operations" description="SLA policies, portal users, API keys, rate feeds, invoices and reconciliation for approved lenders and insurers." actions={
        <>{[['users', 'Users'], ['keys', 'API keys'], ['feeds', 'Rate feeds'], ['invoices', 'Invoices'], ['recon', 'Reconciliation']].map(([to, l]) => <Link key={to} className="inline-flex h-10 items-center rounded-xl border border-line px-4 text-sm font-semibold text-navy hover:bg-surface-blue" to={`/admin/partner-ops/${to}`}>{l}</Link>)}</>} />
      <DataTable<OpsPartner> caption="Approved partners" rows={q.data} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} rowKey={(r) => r.id}
        columns={[
          { key: 'n', header: 'Partner', cell: (r) => <span>{r.name}<span className="block font-mono text-xs text-muted">{r.publicId}</span></span> },
          { key: 't', header: 'Type', cell: (r) => r.type },
          { key: 'u', header: 'Portal users', cell: (r) => r.users, align: 'right' },
          { key: 'k', header: 'Active keys', cell: (r) => r.activeKeys, align: 'right' },
          { key: 's', header: 'SLA', cell: (r) => r.sla ? `${r.sla.firstResponseHours ?? '—'} h / ${r.sla.decisionHours ?? '—'} h` : 'Not set' },
          { key: 'a', header: '', cell: (r) => <Button size="sm" variant="outline" onClick={() => setEdit(r)}>Edit SLA</Button> },
        ]} />
      <Modal open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={edit ? `SLA policy: ${edit.name}` : 'SLA policy'} description="Timers start when a lead is delivered to the partner. Breaches are flagged in the partner inbox.">
        {edit && <SlaEditor partner={edit} onClose={() => setEdit(null)} />}
      </Modal>
    </>
  );
}
