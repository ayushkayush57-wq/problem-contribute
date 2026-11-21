import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, StatusBadge } from '@/components/admin/kit';
import { formatDate, titleCase } from '@/lib/formatting';
import { disableMember, fetchMe, fetchTeam, inviteMember, qk } from '../api';
import type { TeamMember } from '../types';
import { PHeader } from '../ui';

export default function Team() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const isOwner = me.data?.role === 'OWNER';
  const canSee = me.data?.role === 'OWNER' || me.data?.role === 'ADMIN';
  const q = useQuery({ queryKey: qk.team, queryFn: fetchTeam, enabled: canSee });
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [fullName, setName] = useState('');
  const [role, setRole] = useState<'OPS' | 'VIEWER'>('OPS');
  const [target, setTarget] = useState<TeamMember | null>(null);
  const invite = useMutation({
    mutationFn: () => inviteMember({ email: email.trim(), fullName: fullName.trim(), role }),
    onSuccess: () => {
      toast.success('Invitation sent');
      setOpen(false);
      setEmail('');
      setName('');
      void qc.invalidateQueries({ queryKey: qk.team });
    },
  });
  const disable = useMutation({
    mutationFn: (id: string) => disableMember(id),
    onSuccess: () => {
      toast.success('User disabled');
      setTarget(null);
      void qc.invalidateQueries({ queryKey: qk.team });
    },
  });
  const valid = /^\S+@\S+\.\S+$/.test(email) && fullName.trim().length >= 2;
  if (me.data && !canSee)
    return (
      <>
        <PHeader title="Team" />
        <p className="text-sm text-muted">Only owners and admins can see the team.</p>
      </>
    );
  return (
    <>
      <PHeader
        title="Team"
        description="Owners can invite operations and read-only users. Everyone signs in with a password and an authenticator code."
        actions={isOwner ? <Button onClick={() => setOpen(true)}>Invite user</Button> : undefined}
      />
      <DataTable<TeamMember>
        caption="Team members"
        rows={q.data}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'n',
            header: 'Name',
            cell: (r) => (
              <span>
                {r.fullName}
                <span className="block text-xs text-muted">{r.email}</span>
              </span>
            ),
          },
          { key: 'r', header: 'Role', cell: (r) => titleCase(r.role) },
          { key: 'l', header: 'Last sign-in', cell: (r) => formatDate(r.lastLoginAt, true) },
          {
            key: 's',
            header: 'Status',
            cell: (r) => <StatusBadge status={r.disabled ? 'SUSPENDED' : 'ACTIVE'} />,
          },
          {
            key: 'a',
            header: '',
            cell: (r) =>
              isOwner && !r.disabled && r.role !== 'OWNER' ? (
                <Button size="sm" variant="outline" onClick={() => setTarget(r)}>
                  Disable
                </Button>
              ) : null,
          },
        ]}
      />
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Invite a user"
        description="They receive an email to set a password, then enrol an authenticator on first sign-in."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !invite.isPending) invite.mutate();
          }}
        >
          <TextField
            label="Full name"
            required
            value={fullName}
            onChange={(e) => setName(e.target.value)}
          />
          <TextField
            label="Work email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <SelectField
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as 'OPS' | 'VIEWER')}
            options={[
              { value: 'OPS', label: 'Operations (updates leads)' },
              { value: 'VIEWER', label: 'Viewer (read-only)' },
            ]}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={invite.isPending} disabled={!valid}>
              Send invitation
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Disable this user?"
        danger
        confirmLabel="Disable"
        loading={disable.isPending}
        body={
          <>
            {target?.fullName} will be signed out immediately and cannot sign in again until
            Fincaploan re-enables them.
          </>
        }
        onConfirm={() => target && disable.mutate(target.id)}
      />
    </>
  );
}
