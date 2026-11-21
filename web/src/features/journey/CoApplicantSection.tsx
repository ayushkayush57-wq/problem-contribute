import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, UserPlus } from 'lucide-react';
import { ConfirmDialog } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Card, SelectField, Skeleton, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatPaise, titleCase } from '@/lib/formatting';
import * as api from '@/features/vault/api';
import type { CoApplicant } from '@/features/vault/api';

const STATUS_TEXT: Record<CoApplicant['status'], string> = {
  INVITED: 'Waiting for their consent', CONSENTED: 'Consent given', KYC_PENDING: 'Verification in progress', KYC_DONE: 'Verified', DECLINED: 'Declined', REMOVED: 'Removed',
};
const TONE = { INVITED: 'info', CONSENTED: 'success', KYC_PENDING: 'info', KYC_DONE: 'success', DECLINED: 'danger', REMOVED: 'neutral' } as const;
const REL_OPTIONS = api.RELATIONS.map((r) => ({ value: r, label: titleCase(r) }));
const BAND_OPTIONS = api.INCOME_BANDS.map((b) => ({ value: b.value, label: b.label }));

function InviteBox({ url }: { url: string }) {
  return (
    <div className="space-y-2 rounded-lg border border-line bg-surface-blue/60 p-3 text-sm" role="status">
      <p className="font-semibold text-navy">Send this link to your co-applicant</p>
      <p>We do not message them for you yet. They open the link, read the consent text and answer for themselves. It works once and expires in 7 days; it is shown only now.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly aria-label="Invitation link" className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-xs" value={url} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(url).then(() => toast.success('Link copied')).catch(() => toast.error('Could not copy, select and copy it by hand')); }}><Copy className="size-4" aria-hidden />Copy link</Button>
      </div>
    </div>
  );
}

function AddDialog({ appId, open, onOpenChange, onInvite }: { appId: string; open: boolean; onOpenChange: (o: boolean) => void; onInvite: (url: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ relation: 'SPOUSE', fullName: '', phone: '', email: '', pan: '', incomeBand: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const phoneOk = /^(\+?91)?[6-9]\d{9}$/.test(f.phone.replace(/[\s-]/g, ''));
  const panOk = !f.pan || /^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(f.pan.trim());
  const emailOk = !f.email || /^\S+@\S+\.\S+$/.test(f.email.trim());
  const valid = f.fullName.trim().length >= 2 && phoneOk && panOk && emailOk;
  const add = useMutation({
    mutationFn: () => api.addCoApplicant(appId, { relation: f.relation, fullName: f.fullName.trim(), phone: f.phone.replace(/[\s-]/g, ''), ...(f.email ? { email: f.email.trim() } : {}), ...(f.pan ? { pan: f.pan.trim().toUpperCase() } : {}), ...(f.incomeBand ? { incomeBand: f.incomeBand } : {}) }),
    onSuccess: (r) => { toast.success('Co-applicant added'); void qc.invalidateQueries({ queryKey: api.cq.list(appId) }); void qc.invalidateQueries({ queryKey: api.cq.hint(appId) }); if (r.inviteUrl) onInvite(r.inviteUrl); setF({ relation: 'SPOUSE', fullName: '', phone: '', email: '', pan: '', incomeBand: '' }); onOpenChange(false); },
  });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Add a co-applicant" description="They must agree for themselves before their details or income are used." side>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) add.mutate(); }}>
        <SelectField label="Relationship to you" value={f.relation} onChange={set('relation')} options={REL_OPTIONS} />
        <TextField label="Full name" autoComplete="off" value={f.fullName} onChange={set('fullName')} required />
        <TextField label="Mobile number" inputMode="tel" autoComplete="off" value={f.phone} onChange={set('phone')} required error={f.phone && !phoneOk ? 'Enter a 10-digit Indian mobile number' : undefined} hint="Their own number, not yours" />
        <TextField label="Email (optional)" type="email" autoComplete="off" value={f.email} onChange={set('email')} error={!emailOk ? 'Enter a valid email' : undefined} />
        <TextField label="PAN (optional)" autoComplete="off" maxLength={10} value={f.pan} onChange={(e) => setF((s) => ({ ...s, pan: e.target.value.toUpperCase() }))} error={!panOk ? 'PAN looks like ABCDE1234F' : undefined} />
        <SelectField label="Their monthly income (optional)" value={f.incomeBand} onChange={set('incomeBand')} options={BAND_OPTIONS} placeholder="Prefer not to say" hint="Only used once they have given their own consent" />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" loading={add.isPending} disabled={!valid}>Add co-applicant</Button></div>
      </form>
    </Modal>
  );
}

function EditDialog({ appId, co, onClose }: { appId: string; co: CoApplicant | null; onClose: () => void }) {
  return <Modal open={!!co} onOpenChange={(o) => !o && onClose()} title="Edit co-applicant">{co && <EditBody key={co.id} appId={appId} co={co} onClose={onClose} />}</Modal>;
}
function EditBody({ appId, co, onClose }: { appId: string; co: CoApplicant; onClose: () => void }) {
  const qc = useQueryClient();
  const [relation, setRelation] = useState(co.relation);
  const [band, setBand] = useState(co.incomeBand ?? '');
  const save = useMutation({
    mutationFn: () => api.updateCoApplicant(appId, co.id, { relation, incomeBand: band || null }),
    onSuccess: () => { toast.success('Saved'); void qc.invalidateQueries({ queryKey: api.cq.list(appId) }); void qc.invalidateQueries({ queryKey: api.cq.hint(appId) }); onClose(); },
  });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <p className="text-sm text-muted">{co.name} · {co.phoneMasked}. To change the name or number, remove and add them again.</p>
      <SelectField label="Relationship to you" value={relation} onChange={(e) => setRelation(e.target.value)} options={REL_OPTIONS} />
      <SelectField label="Their monthly income" value={band} onChange={(e) => setBand(e.target.value)} options={BAND_OPTIONS} placeholder="Prefer not to say" />
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>Save</Button></div>
    </form>
  );
}

export default function CoApplicantSection({ appId, open: appOpen }: { appId: string; open: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: api.cq.list(appId), queryFn: () => api.listCoApplicants(appId) });
  const hint = useQuery({ queryKey: api.cq.hint(appId), queryFn: () => api.getIncomeHint(appId) });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CoApplicant | null>(null);
  const [removing, setRemoving] = useState<CoApplicant | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: api.cq.list(appId) }); void qc.invalidateQueries({ queryKey: api.cq.hint(appId) }); };
  const remove = useMutation({ mutationFn: (id: string) => api.removeCoApplicant(appId, id), onSuccess: () => { toast.success('Co-applicant removed'); setRemoving(null); refresh(); } });
  const reinvite = useMutation({ mutationFn: (id: string) => api.reinviteCoApplicant(appId, id), onSuccess: (r) => { if (r.inviteUrl) setInvite(r.inviteUrl); refresh(); } });
  const income = hint.data?.coApplicantMonthlyIncomeMinor;
  return (
    <Card className="p-5 sm:p-6" role="region" aria-labelledby="s-coapp">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="s-coapp" className="font-display text-lg font-bold text-navy dark:text-white">Co-applicant</h2>
        <Button size="sm" variant="outline" disabled={!appOpen} onClick={() => setAdding(true)}><UserPlus className="size-4" aria-hidden />Add co-applicant</Button>
      </div>
      <p className="text-sm text-muted">Adding a co-applicant, such as a spouse or parent, can improve what you are eligible for. They get their own invitation and must agree before any of their details are used.</p>
      {invite && <div className="mt-3"><InviteBox url={invite} /></div>}
      {q.isLoading ? <div role="status" aria-label="Loading" className="mt-3"><Skeleton className="h-16 rounded-lg" /></div>
        : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          : !q.data?.length ? <p className="mt-3 text-sm">No co-applicant added.</p>
            : <ul className="mt-3 divide-y divide-line">{q.data.map((c) => (
              <li key={c.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold">{c.name}</span><span className="text-muted">{titleCase(c.relation)} · {c.phoneMasked}{c.panMasked ? ` · PAN ${c.panMasked}` : ''}</span><Badge tone={TONE[c.status]}>{STATUS_TEXT[c.status]}</Badge></div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" disabled={!appOpen} onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}>Edit</Button>
                  {(c.status === 'INVITED' || c.status === 'DECLINED') && <Button size="sm" variant="outline" disabled={!appOpen} loading={reinvite.isPending && reinvite.variables === c.id} onClick={() => reinvite.mutate(c.id)} aria-label={`Send a new invitation link for ${c.name}`}>New invitation link</Button>}
                  <Button size="sm" variant="ghost" disabled={!appOpen} onClick={() => setRemoving(c)} aria-label={`Remove ${c.name}`}>Remove</Button>
                </div>
              </li>))}</ul>}
      {income ? <p className="mt-3 rounded-lg bg-surface-blue p-3 text-sm" role="status">Co-applicant income you can add in the eligibility check: <strong>{formatPaise(income)}</strong> a month. {hint.data?.basis}</p> : null}
      <AddDialog appId={appId} open={adding} onOpenChange={setAdding} onInvite={setInvite} />
      <EditDialog appId={appId} co={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Remove this co-applicant?" danger confirmLabel="Remove" loading={remove.isPending} onConfirm={() => removing && remove.mutate(removing.id)} body="Their consent is withdrawn and their income will no longer count." />
    </Card>
  );
}
