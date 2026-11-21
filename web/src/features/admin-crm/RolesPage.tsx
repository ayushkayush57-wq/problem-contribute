import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ConfirmDialog, PageHeader } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, TextField } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Can } from '@/lib/auth/guards';
import { createRole, deleteRole, getPermissions, getRoles, keys, updateRole } from './api';
import { QueryBoundary, Section } from './shared';
import type { Permission, Role } from './types';

function RoleForm({
  role,
  perms,
  onClose,
}: {
  role?: Role;
  perms: Permission[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [key, setKey] = useState(role?.key ?? '');
  const [name, setName] = useState(role?.name ?? '');
  const [sel, setSel] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const groups = useMemo(() => {
    const g = new Map<string, Permission[]>();
    perms.forEach((p) => {
      const k = p.key.split(':')[0]!;
      g.set(k, [...(g.get(k) ?? []), p]);
    });
    return [...g.entries()];
  }, [perms]);
  const m = useMutation({
    mutationFn: () =>
      role
        ? updateRole(role.id, { name: name.trim(), permissions: [...sel] })
        : createRole({ key, name: name.trim(), permissions: [...sel] }),
    onSuccess: () => {
      toast.success('Role saved');
      void qc.invalidateQueries({ queryKey: keys.roles });
      onClose();
    },
  });
  const toggle = (k: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const bad = !name.trim() || (!role && !/^[a-z][a-z0-9_]{2,48}$/.test(key)) || sel.size > 200;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) m.mutate();
      }}
    >
      <TextField
        label="Key"
        disabled={!!role}
        value={key}
        onChange={(e) => setKey(e.target.value)}
        error={
          key && !role && bad && !/^[a-z][a-z0-9_]{2,48}$/.test(key)
            ? 'Lowercase letters, digits, underscore; 3 to 49 chars'
            : undefined
        }
      />
      <TextField
        label="Name"
        required
        maxLength={100}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <p className="text-xs text-muted">
        {sel.size} permissions. You can only grant permissions you hold; others are disabled. You
        may be asked for your authenticator code.
      </p>
      <div className="space-y-3">
        {groups.map(([g, ps]) => (
          <fieldset key={g} className="rounded-xl border border-line p-2">
            <legend className="px-1 text-xs font-bold uppercase text-muted">{g}</legend>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {ps.map((p) => (
                <label
                  key={p.key}
                  title={p.description}
                  className="flex items-center gap-2 text-xs"
                >
                  <input
                    type="checkbox"
                    className="size-4"
                    disabled={!can(p.key) && !sel.has(p.key)}
                    checked={sel.has(p.key)}
                    onChange={() => toggle(p.key)}
                  />
                  {p.key}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <div className="sticky bottom-0 flex justify-end gap-2 bg-surface py-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending} disabled={bad}>
          Save role
        </Button>
      </div>
    </form>
  );
}

export default function RolesPage() {
  const qc = useQueryClient();
  const roles = useQuery({ queryKey: keys.roles, queryFn: getRoles });
  const perms = useQuery({ queryKey: ['crm', 'permissions'], queryFn: getPermissions });
  const [edit, setEdit] = useState<{ role?: Role } | null>(null);
  const [del, setDel] = useState<Role | null>(null);
  const [view, setView] = useState<Role | null>(null);
  const rm = useMutation({
    mutationFn: (id: string) => deleteRole(id),
    onSuccess: () => {
      toast.success('Role deleted');
      setDel(null);
      void qc.invalidateQueries({ queryKey: keys.roles });
    },
  });
  const groups = useMemo(
    () => [...new Set((perms.data ?? []).map((p) => p.key.split(':')[0]!))],
    [perms.data],
  );
  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="System roles are read-only. A role cannot be deleted while it is assigned to anyone."
        actions={
          <Can perm="roles:manage">
            <Button onClick={() => setEdit({})} disabled={!perms.data}>
              New role
            </Button>
          </Can>
        }
      />
      <div className="space-y-6">
        <Section title="Roles">
          <QueryBoundary q={roles} rows={5}>
            {(rs) => (
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {rs.map((r) => (
                  <li key={r.id} className="rounded-xl border border-line p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        {r.name}{' '}
                        <span className="font-mono text-xs font-normal text-muted">{r.key}</span>
                      </span>
                      {r.isSystem && <Badge>System</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {r.permissions.includes('*')
                        ? 'All permissions'
                        : `${r.permissions.length} permissions`}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setView(r)}>
                        View
                      </Button>
                      {!r.isSystem && (
                        <Can perm="roles:manage">
                          <Button size="sm" variant="outline" onClick={() => setEdit({ role: r })}>
                            Edit
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => setDel(r)}>
                            Delete
                          </Button>
                        </Can>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </QueryBoundary>
        </Section>
        <Section title="Permission matrix">
          <QueryBoundary q={roles}>
            {(rs) =>
              perms.error ? (
                <p className="text-sm text-danger">Could not load permissions.</p>
              ) : !perms.data ? (
                <p className="text-sm text-muted">Loading…</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-xs">
                    <caption className="sr-only">Permissions by role</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="sticky left-0 bg-surface p-2 text-left">
                          Permission
                        </th>
                        {rs.map((r) => (
                          <th key={r.id} scope="col" className="p-1 text-left align-bottom">
                            <span className="inline-block max-w-20 truncate" title={r.key}>
                              {r.key}
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map((g) => (
                        <>
                          <tr key={g}>
                            <th
                              colSpan={rs.length + 1}
                              scope="colgroup"
                              className="bg-surface-blue p-1.5 text-left uppercase text-muted"
                            >
                              {g}
                            </th>
                          </tr>
                          {perms.data
                            .filter((p) => p.key.startsWith(`${g}:`))
                            .map((p) => (
                              <tr key={p.key} className="border-t border-line">
                                <th
                                  scope="row"
                                  className="sticky left-0 bg-surface p-1.5 text-left font-mono font-normal"
                                  title={p.description}
                                >
                                  {p.key}
                                </th>
                                {rs.map((r) => {
                                  const has =
                                    r.permissions.includes('*') || r.permissions.includes(p.key);
                                  return (
                                    <td key={r.id} className="p-1 text-center">
                                      {has ? (
                                        <span aria-label="granted">Yes</span>
                                      ) : (
                                        <span aria-label="not granted" className="text-muted">
                                          -
                                        </span>
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                        </>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            }
          </QueryBoundary>
        </Section>
      </div>
      <Modal
        open={!!edit}
        onOpenChange={(o) => !o && setEdit(null)}
        side
        title={edit?.role ? `Edit ${edit.role.name}` : 'New role'}
      >
        {edit && perms.data && (
          <RoleForm role={edit.role} perms={perms.data} onClose={() => setEdit(null)} />
        )}
      </Modal>
      <Modal open={!!view} onOpenChange={(o) => !o && setView(null)} side title={view?.name ?? ''}>
        {view && (
          <ul className="columns-2 text-xs font-mono">
            {view.permissions.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </Modal>
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        danger
        title={`Delete role ${del?.name ?? ''}?`}
        confirmLabel="Delete"
        loading={rm.isPending}
        onConfirm={() => del && rm.mutate(del.id)}
        body={
          <p>
            This fails if the role is still assigned. You may be asked for your authenticator code.
          </p>
        }
      />
    </>
  );
}
