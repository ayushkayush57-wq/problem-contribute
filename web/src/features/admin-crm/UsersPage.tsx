import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ConfirmDialog,
  DataTable,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, SelectField, TextField } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import { assignRole, createUser, disableUser, getRoles, keys, resetMfa } from './api';
import { ShortId } from './shared';
import type { StaffUser } from './types';

const pwOk = (p: string) =>
  p.length >= 12 && p.length <= 128 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p);

function CreateForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const roles = useQuery({ queryKey: keys.roles, queryFn: getRoles });
  const [f, setF] = useState({ email: '', fullName: '', password: '' });
  const [ids, setIds] = useState<Set<string>>(new Set());
  const m = useMutation({
    mutationFn: () =>
      createUser({ ...f, email: f.email.trim(), fullName: f.fullName.trim(), roleIds: [...ids] }),
    onSuccess: () => {
      toast.success('Staff user created');
      void qc.invalidateQueries({ queryKey: keys.users });
      onClose();
    },
  });
  const bad =
    !/^\S+@\S+\.\S+$/.test(f.email) || !f.fullName.trim() || !pwOk(f.password) || ids.size > 10;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) m.mutate();
      }}
      autoComplete="off"
    >
      <TextField
        label="Email"
        type="email"
        required
        value={f.email}
        onChange={(e) => setF({ ...f, email: e.target.value })}
      />
      <TextField
        label="Full name"
        required
        maxLength={120}
        value={f.fullName}
        onChange={(e) => setF({ ...f, fullName: e.target.value })}
      />
      <TextField
        label="Initial password"
        type="password"
        autoComplete="new-password"
        required
        value={f.password}
        onChange={(e) => setF({ ...f, password: e.target.value })}
        error={
          f.password && !pwOk(f.password)
            ? '12 to 128 characters with upper case, lower case and a digit'
            : undefined
        }
      />
      <fieldset>
        <legend className="text-sm font-medium text-ink">
          Roles (up to 10; you can only grant permissions you hold)
        </legend>
        <div className="mt-1 max-h-48 space-y-1 overflow-y-auto rounded-xl border border-line p-2">
          {(roles.data ?? []).map((r) => (
            <label key={r.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={ids.has(r.id)}
                onChange={() =>
                  setIds((s) => {
                    const n = new Set(s);
                    if (n.has(r.id)) n.delete(r.id);
                    else n.add(r.id);
                    return n;
                  })
                }
              />
              {r.name} <span className="text-xs text-muted">{r.key}</span>
            </label>
          ))}
          {roles.isLoading && <p className="text-xs text-muted">Loading roles…</p>}
          {roles.error != null && <p className="text-xs text-danger">Could not load roles.</p>}
        </div>
      </fieldset>
      <p className="text-xs text-muted">You may be asked for your authenticator code.</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending} disabled={bad}>
          Create user
        </Button>
      </div>
    </form>
  );
}

function AssignRole({ user, onClose }: { user: StaffUser; onClose: () => void }) {
  const qc = useQueryClient();
  const roles = useQuery({ queryKey: keys.roles, queryFn: getRoles });
  const [roleId, setRoleId] = useState('');
  const m = useMutation({
    mutationFn: () => assignRole(user.id, roleId),
    onSuccess: () => {
      toast.success('Role assigned');
      void qc.invalidateQueries({ queryKey: keys.users });
      onClose();
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (roleId) m.mutate();
      }}
    >
      <SelectField
        label="Role"
        value={roleId}
        onChange={(e) => setRoleId(e.target.value)}
        placeholder="Select…"
        options={(roles.data ?? [])
          .filter((r) => !user.roles.includes(r.key))
          .map((r) => ({ value: r.id, label: `${r.name} (${r.key})` }))}
        hint="Roles cannot be removed once assigned (no API)."
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending} disabled={!roleId}>
          Assign
        </Button>
      </div>
    </form>
  );
}

export default function UsersPage() {
  const qc = useQueryClient();
  const { set, page } = useUrlFilters({});
  const q = usePagedQuery<StaffUser>(keys.users, '/admin/users', { page, pageSize: 25 });
  const [create, setCreate] = useState(false);
  const [assign, setAssign] = useState<StaffUser | null>(null);
  const [dis, setDis] = useState<StaffUser | null>(null);
  const [mfa, setMfa] = useState<StaffUser | null>(null);
  const done = () => void qc.invalidateQueries({ queryKey: keys.users });
  const disable = useMutation({
    mutationFn: (id: string) => disableUser(id),
    onSuccess: () => {
      toast.success('User disabled and sessions revoked');
      setDis(null);
      done();
    },
  });
  const reset = useMutation({
    mutationFn: (id: string) => resetMfa(id),
    onSuccess: () => {
      toast.success('MFA reset');
      setMfa(null);
      done();
    },
  });
  return (
    <>
      <PageHeader
        title="Staff users"
        description="Disabling is permanent from this screen: there is no re-enable endpoint."
        actions={
          <Can perm="users:create">
            <Button onClick={() => setCreate(true)}>New staff user</Button>
          </Can>
        }
      />
      <DataTable
        caption="Staff users"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data?.items}
        rowKey={(u) => u.id}
        columns={[
          {
            key: 'n',
            header: 'User',
            cell: (u) => (
              <span className="font-semibold">
                {u.fullName}
                <span className="block text-xs font-normal text-muted">{u.email}</span>
              </span>
            ),
          },
          { key: 'id', header: 'Id', cell: (u) => <ShortId id={u.id} /> },
          { key: 's', header: 'Status', cell: (u) => <StatusBadge status={u.status} /> },
          {
            key: 'r',
            header: 'Roles',
            cell: (u) => (
              <span className="flex flex-wrap gap-1">
                {u.roles.length ? u.roles.map((r) => <Badge key={r}>{r}</Badge>) : '—'}
              </span>
            ),
          },
          { key: 'l', header: 'Last login', cell: (u) => formatDate(u.lastLoginAt, true) },
          {
            key: 'a',
            header: 'Actions',
            cell: (u) =>
              u.status === 'ACTIVE' ? (
                <div className="flex flex-wrap gap-1.5">
                  <Can perm="roles:assign">
                    <Button size="sm" variant="outline" onClick={() => setAssign(u)}>
                      Add role
                    </Button>
                  </Can>
                  <Can perm="users:reset_mfa">
                    <Button size="sm" variant="outline" onClick={() => setMfa(u)}>
                      Reset MFA
                    </Button>
                  </Can>
                  <Can perm="users:disable">
                    <Button size="sm" variant="danger" onClick={() => setDis(u)}>
                      Disable
                    </Button>
                  </Can>
                </div>
              ) : null,
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}
      <Modal open={create} onOpenChange={setCreate} side title="New staff user">
        <CreateForm onClose={() => setCreate(false)} />
      </Modal>
      <Modal
        open={!!assign}
        onOpenChange={(o) => !o && setAssign(null)}
        title={`Add role for ${assign?.fullName ?? ''}`}
      >
        {assign && <AssignRole user={assign} onClose={() => setAssign(null)} />}
      </Modal>
      <ConfirmDialog
        open={!!dis}
        onOpenChange={(o) => !o && setDis(null)}
        danger
        title={`Disable ${dis?.fullName ?? ''}?`}
        confirmLabel="Disable"
        loading={disable.isPending}
        onConfirm={() => dis && disable.mutate(dis.id)}
        body={
          <p>
            All of this person’s sessions are revoked immediately and they cannot sign in. This
            cannot be undone from the console.
          </p>
        }
      />
      <ConfirmDialog
        open={!!mfa}
        onOpenChange={(o) => !o && setMfa(null)}
        danger
        title={`Reset MFA for ${mfa?.fullName ?? ''}?`}
        confirmLabel="Reset MFA"
        loading={reset.isPending}
        onConfirm={() => mfa && reset.mutate(mfa.id)}
        body={<p>They must enrol an authenticator again at next sign-in.</p>}
      />
    </>
  );
}
