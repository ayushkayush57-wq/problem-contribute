import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { EmptyState, SelectField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import type { TeamMember } from '@/features/partner-portal/types';
import { createUser, fetchUsers, qk, resendInvite, setUserDisabled } from '../api';
import { PartnerSelect } from '../ui';

const PERM = 'partners:portal_manage';
export default function Users() {
  const qc = useQueryClient();
  const f = useUrlFilters({ partner: '' });
  const id = f.values.partner;
  const q = useQuery({ queryKey: qk.users(id), queryFn: () => fetchUsers(id), enabled: !!id });
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [fullName, setName] = useState('');
  const [role, setRole] = useState('OWNER');
  const [target, setTarget] = useState<{ m: TeamMember; disable: boolean } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: qk.users(id) });
  const create = useMutation({ mutationFn: () => createUser(id, { email: email.trim(), fullName: fullName.trim(), role }), onSuccess: () => { toast.success('User created; an invitation email was sent'); setOpen(false); setEmail(''); setName(''); void refresh(); } });
  const toggle = useMutation({ mutationFn: (x: { m: TeamMember; disable: boolean }) => setUserDisabled(id, x.m.id, x.disable), onSuccess: () => { toast.success('Updated'); setTarget(null); void refresh(); } });
  const resend = useMutation({ mutationFn: (m: TeamMember) => resendInvite(id, m.id), onSuccess: () => toast.success('Invitation re-sent') });
  const valid = /^\S+@\S+\.\S+$/.test(email) && fullName.trim().length >= 2;
  return (
    <>
      <PageHeader title="Partner users" breadcrumbs={[{ label: 'Partner operations', to: '/admin/partner-ops' }, { label: 'Users' }]} description="Lender and insurer portal accounts. Creating or disabling a user needs a fresh authenticator code." actions={<Can perm={PERM}><Button disabled={!id} onClick={() => setOpen(true)}>Add user</Button></Can>} />
      <div className="mb-4"><PartnerSelect value={id} onChange={(v) => f.set({ partner: v })} all="Choose a partner" /></div>
      {!id ? <EmptyState title="Choose a partner" body="Select a partner to see its portal users." /> : (
        <DataTable<TeamMember> caption="Partner users" rows={q.data} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} rowKey={(r) => r.id}
          columns={[
            { key: 'n', header: 'Name', cell: (r) => <span>{r.fullName}<span className="block text-xs text-muted">{r.email}</span></span> },
            { key: 'r', header: 'Role', cell: (r) => titleCase(r.role) },
            { key: 'l', header: 'Last sign-in', cell: (r) => formatDate(r.lastLoginAt, true) },
            { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.disabled ? 'SUSPENDED' : 'ACTIVE'} /> },
            { key: 'a', header: '', cell: (r) => (
              <Can perm={PERM}><span className="flex gap-2">
                {!r.disabled && <Button size="sm" variant="ghost" loading={resend.isPending && resend.variables?.id === r.id} onClick={() => resend.mutate(r)}>Resend invite</Button>}
                <Button size="sm" variant="outline" onClick={() => setTarget({ m: r, disable: !r.disabled })}>{r.disabled ? 'Enable' : 'Disable'}</Button></span></Can>) },
          ]} />)}
      <Modal open={open} onOpenChange={setOpen} title="Add partner user" description="They get an email to set a password and enrol an authenticator.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid && !create.isPending) create.mutate(); }}>
          <TextField label="Full name" required value={fullName} onChange={(e) => setName(e.target.value)} />
          <TextField label="Work email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <SelectField label="Role" value={role} onChange={(e) => setRole(e.target.value)} options={['OWNER', 'ADMIN', 'OPS', 'VIEWER'].map((r) => ({ value: r, label: titleCase(r) }))} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={create.isPending} disabled={!valid}>Create user</Button></div>
        </form>
      </Modal>
      <ConfirmDialog open={!!target} onOpenChange={(o) => !o && setTarget(null)} title={target?.disable ? 'Disable user?' : 'Enable user?'} danger={target?.disable} confirmLabel={target?.disable ? 'Disable' : 'Enable'} loading={toggle.isPending}
        body={target?.disable ? 'The user is signed out immediately.' : 'The user can sign in again.'} onConfirm={() => target && toggle.mutate(target)} />
    </>
  );
}
