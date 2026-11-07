import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import type { ApiKey, NewApiKey } from '@/features/partner-portal/types';
import { CopyBtn } from '@/features/partner-portal/ui';
import { createKey, fetchKeys, qk, revokeKey } from '../api';
import { PartnerSelect } from '../ui';

const SCOPES = ['leads:read', 'leads:write', 'hmac:required'];
export default function Keys() {
  const qc = useQueryClient();
  const f = useUrlFilters({ partner: '' });
  const params = { partnerId: f.values.partner || undefined };
  const q = useQuery({ queryKey: qk.keys(params), queryFn: () => fetchKeys(params) });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['leads:read']);
  const [created, setCreated] = useState<NewApiKey | null>(null);
  const [rev, setRev] = useState<ApiKey | null>(null);
  const create = useMutation({ mutationFn: () => createKey({ partnerId: f.values.partner, name: name.trim(), scopes }), onSuccess: (k) => { setCreated(k); setOpen(false); setName(''); void qc.invalidateQueries({ queryKey: ['ops', 'keys'] }); } });
  const revoke = useMutation({ mutationFn: (id: string) => revokeKey(id), onSuccess: () => { toast.success('Key revoked'); setRev(null); void qc.invalidateQueries({ queryKey: ['ops', 'keys'] }); } });
  return (
    <>
      <PageHeader title="Partner API keys" breadcrumbs={[{ label: 'Partner operations', to: '/admin/partner-ops' }, { label: 'API keys' }]} description="Overview of machine API keys across partners. Key secrets are never shown again after creation." actions={<Can perm="partners:portal_manage"><Button disabled={!f.values.partner} onClick={() => setOpen(true)}>Create key for selected partner</Button></Can>} />
      <div className="mb-4"><PartnerSelect value={f.values.partner} onChange={(v) => f.set({ partner: v })} /></div>
      <DataTable<ApiKey> caption="API keys" rows={q.data} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} rowKey={(r) => r.id}
        columns={[
          { key: 'p', header: 'Partner', cell: (r) => r.partner?.displayName ?? '—' },
          { key: 'n', header: 'Key', cell: (r) => <span>{r.name}<span className="block font-mono text-xs text-muted">{r.prefix}…</span></span> },
          { key: 's', header: 'Scopes', cell: (r) => r.scopes.join(', ') },
          { key: 'u', header: 'Last used', cell: (r) => formatDate(r.lastUsedAt, true) },
          { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.revokedAt ? 'REVOKED' : 'ACTIVE'} /> },
          { key: 'a', header: '', cell: (r) => !r.revokedAt ? <Can perm="partners:portal_manage"><Button size="sm" variant="outline" onClick={() => setRev(r)}>Revoke</Button></Can> : null },
        ]} />
      <Modal open={open} onOpenChange={setOpen} title="Create API key">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 3 && scopes.length && !create.isPending) create.mutate(); }}>
          <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} />
          <fieldset><legend className="mb-1 text-sm font-medium text-navy">Scopes</legend>{SCOPES.map((s) => <label key={s} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes((c) => e.target.checked ? [...c, s] : c.filter((x) => x !== s))} />{s}</label>)}</fieldset>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={create.isPending} disabled={name.trim().length < 3 || !scopes.length}>Create</Button></div>
        </form>
      </Modal>
      <Modal open={!!created} onOpenChange={(o) => !o && setCreated(null)} title="Copy the key now">
        <p className="text-sm">Shown once. Hand it to the partner over a secure channel.</p>
        <code className="mt-3 block break-all rounded bg-surface-blue p-3 text-xs select-all">{created?.key}</code>
        <div className="mt-4 flex justify-end gap-2">{created && <CopyBtn text={created.key} label="Copy key" />}<Button onClick={() => setCreated(null)}>Done</Button></div>
      </Modal>
      <ConfirmDialog open={!!rev} onOpenChange={(o) => !o && setRev(null)} title="Revoke key?" danger confirmLabel="Revoke" loading={revoke.isPending} body="The partner's systems using this key will be rejected immediately." onConfirm={() => rev && revoke.mutate(rev.id)} />
    </>
  );
}
