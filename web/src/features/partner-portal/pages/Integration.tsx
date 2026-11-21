import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, Pagination, StatusBadge } from '@/components/admin/kit';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import {
  createKey,
  fetchDeliveries,
  fetchKeys,
  fetchMe,
  fetchWebhook,
  qk,
  replayDelivery,
  revokeKey,
} from '../api';
import type { ApiKey, Delivery, NewApiKey } from '../types';
import { CopyBtn, PHeader, QView } from '../ui';

const SCOPES = [
  { v: 'leads:read', l: 'Read lead status (GET /leads)' },
  { v: 'leads:write', l: 'Report lead status (POST /leads/:ref/status)' },
  { v: 'hmac:required', l: 'Also require a request signature' },
];

function Keys({ canCreate }: { canCreate: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.keys, queryFn: fetchKeys });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['leads:read']);
  const [created, setCreated] = useState<NewApiKey | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const create = useMutation({
    mutationFn: () => createKey({ name: name.trim(), scopes }),
    onSuccess: (k) => {
      setCreated(k);
      setOpen(false);
      setName('');
      void qc.invalidateQueries({ queryKey: qk.keys });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeKey(id),
    onSuccess: () => {
      toast.success('Key revoked');
      setRevoking(null);
      void qc.invalidateQueries({ queryKey: qk.keys });
    },
  });
  const valid = name.trim().length >= 3 && scopes.length > 0;
  return (
    <section aria-labelledby="keys-h" className="mb-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="keys-h" className="font-display text-lg font-bold text-navy">
          API keys
        </h2>
        {canCreate && (
          <Button size="sm" onClick={() => setOpen(true)}>
            Create key
          </Button>
        )}
      </div>
      <p className="mb-3 text-sm text-muted">
        Keys authenticate the machine API under <code>/api/v1/partner/api/v1</code>. A key is shown
        only once, when created.
      </p>
      <QView q={q} rows={2}>
        <DataTable<ApiKey>
          caption="API keys"
          rows={q.data}
          rowKey={(r) => r.id}
          empty={<Card className="p-5 text-sm text-muted">No keys yet.</Card>}
          columns={[
            {
              key: 'n',
              header: 'Name',
              cell: (r) => (
                <span>
                  {r.name}
                  <span className="block font-mono text-xs text-muted">{r.prefix}…</span>
                </span>
              ),
            },
            { key: 's', header: 'Scopes', cell: (r) => r.scopes.join(', ') },
            { key: 'u', header: 'Last used', cell: (r) => formatDate(r.lastUsedAt, true) },
            {
              key: 'st',
              header: 'Status',
              cell: (r) => <StatusBadge status={r.revokedAt ? 'REVOKED' : 'ACTIVE'} />,
            },
            {
              key: 'a',
              header: '',
              cell: (r) =>
                !r.revokedAt && canCreate ? (
                  <Button size="sm" variant="outline" onClick={() => setRevoking(r)}>
                    Revoke
                  </Button>
                ) : null,
            },
          ]}
        />
      </QView>
      <Modal open={open} onOpenChange={setOpen} title="Create API key">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !create.isPending) create.mutate();
          }}
        >
          <TextField
            label="Name"
            required
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            hint="For example: production status sync"
          />
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-navy">Scopes</legend>
            {SCOPES.map((s) => (
              <label key={s.v} className="flex items-center gap-2 py-1 text-sm">
                <input
                  type="checkbox"
                  checked={scopes.includes(s.v)}
                  onChange={(e) =>
                    setScopes((c) => (e.target.checked ? [...c, s.v] : c.filter((x) => x !== s.v)))
                  }
                />
                {s.l}
              </label>
            ))}
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!valid}>
              Create
            </Button>
          </div>
        </form>
      </Modal>
      <Modal
        open={!!created}
        onOpenChange={(o) => !o && setCreated(null)}
        title="Copy your new key"
      >
        <p className="text-sm">
          This is the only time the full key is shown. Store it in your secrets manager.
        </p>
        <code className="mt-3 block break-all rounded bg-surface-blue p-3 text-xs select-all">
          {created?.key}
        </code>
        <div className="mt-4 flex justify-end gap-2">
          {created && <CopyBtn text={created.key} label="Copy key" />}
          <Button onClick={() => setCreated(null)}>Done</Button>
        </div>
      </Modal>
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke this key?"
        danger
        confirmLabel="Revoke"
        loading={revoke.isPending}
        body={
          <>
            Systems using <strong>{revoking?.name}</strong> will immediately get 401 errors.
          </>
        }
        onConfirm={() => revoking && revoke.mutate(revoking.id)}
      />
    </section>
  );
}

function Webhook({ canReplay }: { canReplay: boolean }) {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: qk.webhook, queryFn: fetchWebhook });
  const f = useUrlFilters({});
  const params = { page: f.page, pageSize: 10 };
  const log = useQuery({ queryKey: qk.deliveries(params), queryFn: () => fetchDeliveries(params) });
  const replay = useMutation({
    mutationFn: (id: string) => replayDelivery(id),
    onSuccess: (r) => {
      toast.success(`Replayed: ${r.result.toLowerCase()}`);
      void qc.invalidateQueries({ queryKey: ['partner', 'deliveries'] });
    },
  });
  return (
    <section aria-labelledby="wh-h">
      <h2 id="wh-h" className="mb-3 font-display text-lg font-bold text-navy">
        Webhook console
      </h2>
      <QView q={info} rows={1}>
        {info.data && (
          <Card className="mb-4 p-5 text-sm">
            <p>Send signed events to:</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <code className="break-all rounded bg-surface-blue px-2 py-1 text-xs">
                {info.data.endpoint}
              </code>
              <CopyBtn text={info.data.endpoint} />
            </div>
            <p className="mt-3">
              <StatusBadge status={info.data.signingConfigured ? 'ACTIVE' : 'PENDING'} />{' '}
              {info.data.signingConfigured
                ? 'Signing secret configured.'
                : 'No signing secret yet. Ask your account manager to configure one.'}
            </p>
            <p className="mt-2 text-xs text-muted">
              {info.data.signature}. Event types: {info.data.eventTypes.join(', ')}.{' '}
              {info.data.note}
            </p>
          </Card>
        )}
      </QView>
      <DataTable<Delivery>
        caption="Webhook and API deliveries"
        rows={log.data?.items}
        loading={log.isPending}
        error={log.error}
        onRetry={() => void log.refetch()}
        rowKey={(r) => r.id}
        columns={[
          { key: 'at', header: 'Received', cell: (r) => formatDate(r.receivedAt, true) },
          {
            key: 'ev',
            header: 'Event',
            cell: (r) => (
              <span>
                {r.type}
                <span className="block font-mono text-xs text-muted">{r.eventId}</span>
              </span>
            ),
          },
          { key: 'lead', header: 'Lead', cell: (r) => r.leadRef ?? '—' },
          { key: 'via', header: 'Channel', cell: (r) => r.via },
          {
            key: 'res',
            header: 'Result',
            cell: (r) => <StatusBadge status={r.result ?? 'PENDING'} />,
          },
          {
            key: 'a',
            header: '',
            cell: (r) =>
              canReplay ? (
                <Button
                  size="sm"
                  variant="outline"
                  loading={replay.isPending && replay.variables === r.id}
                  onClick={() => replay.mutate(r.id)}
                >
                  Replay
                </Button>
              ) : null,
          },
        ]}
      />
      {log.data && (
        <Pagination
          page={f.page}
          pageSize={10}
          total={log.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
    </section>
  );
}

export default function Integration() {
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const role = me.data?.role;
  return (
    <>
      <PHeader
        title="API keys & webhooks"
        description="Connect your systems: push lead status by API key or signed webhook, and review every delivery."
      />
      {role === 'OWNER' || role === 'ADMIN' ? (
        <Keys canCreate={role === 'OWNER'} />
      ) : (
        <p className="mb-6 text-sm text-muted">API keys are visible to owners and admins.</p>
      )}
      <Webhook canReplay={!!role && role !== 'VIEWER'} />
    </>
  );
}
