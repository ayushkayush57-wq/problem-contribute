import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { DataTable, PageHeader } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, TextField } from '@/components/ui/primitives';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import { getFlags, getSettings, keys, putFlag, putSetting } from './api';
import { parseSettingResponse } from './lib';
import { QueryBoundary, Section } from './shared';
import type { Flag, Setting } from './types';

const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

function SettingEditor({
  s,
  onClose,
  onPending,
}: {
  s: Setting;
  onClose: () => void;
  onPending: (id: string) => void;
}) {
  const qc = useQueryClient();
  const isBool = typeof s.value === 'boolean';
  const isNum = typeof s.value === 'number';
  const [v, setV] = useState(show(s.value));
  const m = useMutation({
    mutationFn: () => putSetting(s.key, isBool ? v === 'true' : isNum ? Number(v) : v),
    onSuccess: (r) => {
      const res = parseSettingResponse(r.status, r.body);
      void qc.invalidateQueries({ queryKey: keys.settings });
      if (res.kind === 'pending') {
        onPending(res.approvalId);
        toast.info('Sent for approval. The value is not changed yet.');
      } else toast.success('Setting applied');
      onClose();
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate();
      }}
    >
      <p className="text-sm text-muted">{s.description}</p>
      {isBool ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={v === 'true'}
            onChange={(e) => setV(String(e.target.checked))}
          />
          Enabled
        </label>
      ) : (
        <TextField
          label="Value"
          type={isNum ? 'number' : 'text'}
          value={v}
          onChange={(e) => setV(e.target.value)}
          required
        />
      )}
      {s.requiresApproval && (
        <p className="rounded-xl bg-[color-mix(in_srgb,var(--brand-gold)_14%,var(--surface))] p-3 text-sm text-warning">
          This setting needs a second approver. Saving sends a request; nothing changes until it is
          approved.
        </p>
      )}
      <p className="text-xs text-muted">
        You may be asked for your authenticator code. The server validates the allowed range.
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending}>
          {s.requiresApproval ? 'Submit for approval' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

function FlagForm({ flag, onClose }: { flag?: Flag; onClose: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState(flag?.key ?? '');
  const [enabled, setEnabled] = useState(flag?.enabled ?? false);
  const [desc, setDesc] = useState(flag?.description ?? '');
  const m = useMutation({
    mutationFn: () => putFlag(key, { enabled, description: desc.trim() || undefined }),
    onSuccess: () => {
      toast.success('Flag saved');
      void qc.invalidateQueries({ queryKey: keys.flags });
      onClose();
    },
  });
  const badKey = !/^[a-z][a-z0-9_.-]{2,63}$/.test(key);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!badKey) m.mutate();
      }}
    >
      <TextField
        label="Key"
        value={key}
        disabled={!!flag}
        onChange={(e) => setKey(e.target.value)}
        error={key && badKey ? 'Lowercase letters, digits, . _ -; 3 to 64 characters' : undefined}
      />
      <TextField
        label="Description"
        maxLength={300}
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Enabled
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending} disabled={badKey}>
          Save
        </Button>
      </div>
    </form>
  );
}

export default function SettingsPage() {
  const settings = useQuery({ queryKey: keys.settings, queryFn: getSettings });
  const flags = useQuery({ queryKey: keys.flags, queryFn: getFlags });
  const [edit, setEdit] = useState<Setting | null>(null);
  const [flagEdit, setFlagEdit] = useState<{ flag?: Flag } | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Settings & feature flags"
        description="Changes can take a few seconds to take effect because values are cached."
      />
      {sent !== null && (
        <div
          role="status"
          className="mb-4 rounded-xl border border-line bg-surface-blue p-3 text-sm"
        >
          Sent for approval.{' '}
          {sent ? (
            <Link
              className="font-semibold text-brand-deep underline"
              to={`/admin/approvals/${sent}`}
            >
              View approval request
            </Link>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setSent(null)}>
            Dismiss
          </Button>
        </div>
      )}
      <div className="space-y-6">
        <Section title="Settings">
          <QueryBoundary q={settings} rows={6}>
            {(rows) => (
              <DataTable
                caption="Settings"
                rows={rows}
                rowKey={(s) => s.key}
                columns={[
                  {
                    key: 'k',
                    header: 'Key',
                    cell: (s) => (
                      <span>
                        <span className="font-mono text-xs">{s.key}</span>
                        <span className="block text-xs text-muted">{s.description}</span>
                      </span>
                    ),
                  },
                  {
                    key: 'v',
                    header: 'Value',
                    cell: (s) => (
                      <span className="font-mono text-xs">
                        {show(s.value)} {s.isDefault && <Badge>Default</Badge>}
                      </span>
                    ),
                  },
                  {
                    key: 'a',
                    header: 'Approval',
                    cell: (s) =>
                      s.pendingApproval ? (
                        <Link
                          className="text-brand-deep underline"
                          to={`/admin/approvals/${s.pendingApproval.id}`}
                        >
                          <Badge tone="warning">
                            Pending: {show(s.pendingApproval.payload.value)}
                          </Badge>
                        </Link>
                      ) : s.requiresApproval ? (
                        <Badge tone="info">Needs approval</Badge>
                      ) : (
                        '—'
                      ),
                  },
                  { key: 'u', header: 'Updated', cell: (s) => formatDate(s.updatedAt, true) },
                  {
                    key: 'e',
                    header: '',
                    cell: (s) => (
                      <Can perm="settings:manage">
                        <Button size="sm" variant="outline" onClick={() => setEdit(s)}>
                          Edit
                        </Button>
                      </Can>
                    ),
                  },
                ]}
              />
            )}
          </QueryBoundary>
        </Section>
        <Section
          title="Feature flags"
          actions={
            <Can perm="flags:manage">
              <Button size="sm" onClick={() => setFlagEdit({})}>
                New flag
              </Button>
            </Can>
          }
        >
          <p className="mb-2 text-xs text-muted">
            No application code reads these flags yet, so toggling has no runtime effect.
          </p>
          <QueryBoundary q={flags}>
            {(rows) =>
              rows.length === 0 ? (
                <p className="text-sm text-muted">No flags defined.</p>
              ) : (
                <DataTable
                  caption="Feature flags"
                  rows={rows}
                  rowKey={(f) => f.id}
                  columns={[
                    {
                      key: 'k',
                      header: 'Key',
                      cell: (f) => <span className="font-mono text-xs">{f.key}</span>,
                    },
                    {
                      key: 's',
                      header: 'State',
                      cell: (f) =>
                        f.enabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>,
                    },
                    { key: 'd', header: 'Description', cell: (f) => f.description ?? '—' },
                    { key: 'u', header: 'Updated', cell: (f) => formatDate(f.updatedAt, true) },
                    {
                      key: 'e',
                      header: '',
                      cell: (f) => (
                        <Can perm="flags:manage">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setFlagEdit({ flag: f })}
                          >
                            Edit
                          </Button>
                        </Can>
                      ),
                    },
                  ]}
                />
              )
            }
          </QueryBoundary>
        </Section>
      </div>
      <Modal open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={edit?.key ?? ''}>
        {edit && <SettingEditor s={edit} onClose={() => setEdit(null)} onPending={setSent} />}
      </Modal>
      <Modal
        open={!!flagEdit}
        onOpenChange={(o) => !o && setFlagEdit(null)}
        title={flagEdit?.flag ? 'Edit flag' : 'New flag'}
      >
        {flagEdit && <FlagForm flag={flagEdit.flag} onClose={() => setFlagEdit(null)} />}
      </Modal>
    </>
  );
}
