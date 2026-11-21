import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import { getTemplates, keys, putTemplate } from './api';
import { get } from '@/lib/api/client';
import { FilterRow, QueryBoundary } from './shared';
import type { NotifLog, NotifTemplate } from './types';

function TemplateForm({ t, onClose }: { t: NotifTemplate; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    category: t.category,
    subject: t.subject ?? '',
    body: t.body,
    vars: t.allowedVariables.join(', '),
    active: t.active,
  });
  const vars = f.vars
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const badWa = t.channel === 'WHATSAPP' && !/^[a-z0-9_]{1,512}$/.test(f.subject);
  const badVars = vars.some((v) => !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(v)) || vars.length > 20;
  const used = [...f.body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!);
  const unknown = used.filter((u) => !vars.includes(u));
  const m = useMutation({
    mutationFn: () =>
      putTemplate(t.key, t.channel, {
        category: f.category,
        subject: f.subject.trim() || undefined,
        body: f.body,
        allowedVariables: vars,
        active: f.active,
      }),
    onSuccess: () => {
      toast.success('Template saved');
      void qc.invalidateQueries({ queryKey: keys.templates });
      onClose();
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!badVars && !badWa && f.body.length >= 3) m.mutate();
      }}
    >
      <SelectField
        label="Category"
        value={f.category}
        onChange={(e) => setF({ ...f, category: e.target.value })}
        options={['TRANSACTIONAL', 'SECURITY', 'MARKETING'].map((v) => ({ value: v, label: v }))}
      />
      {t.channel === 'EMAIL' && (
        <TextField
          label="Subject"
          maxLength={200}
          value={f.subject}
          onChange={(e) => setF({ ...f, subject: e.target.value })}
        />
      )}
      {t.channel === 'WHATSAPP' && (
        <TextField
          label="Approved template id"
          required
          maxLength={512}
          value={f.subject}
          onChange={(e) => setF({ ...f, subject: e.target.value.toLowerCase() })}
          hint="The exact template name approved in WhatsApp Business Manager (lowercase letters, digits, underscores). Business-initiated WhatsApp messages can only use approved templates; body variables are sent in the order listed under Allowed variables."
          error={
            f.subject && !/^[a-z0-9_]{1,512}$/.test(f.subject)
              ? 'Lowercase letters, digits and underscores only'
              : undefined
          }
        />
      )}
      <TextAreaField
        label="Body"
        required
        minLength={3}
        maxLength={5000}
        value={f.body}
        onChange={(e) => setF({ ...f, body: e.target.value })}
        error={
          unknown.length
            ? `Placeholders not in allowed variables: ${unknown.join(', ')}`
            : undefined
        }
      />
      <TextField
        label="Allowed variables"
        value={f.vars}
        onChange={(e) => setF({ ...f, vars: e.target.value })}
        hint="Comma separated, letters, digits and underscores"
        error={badVars ? 'Invalid variable name or more than 20' : undefined}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={f.active}
          onChange={(e) => setF({ ...f, active: e.target.checked })}
        />
        Active
      </label>
      <p className="text-xs text-muted">
        Saving creates version {t.version + 1}. Preview and test-send are not available.
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={m.isPending} disabled={badVars || badWa}>
          Save
        </Button>
      </div>
    </form>
  );
}

interface Health {
  windowHours: number;
  production: boolean;
  adapters: { channel: string; provider: string; simulator: boolean; configured: boolean }[];
  channels: {
    channel: string;
    sent: number;
    failed: number;
    skipped: number;
    queued: number;
    failureRate: number | null;
  }[];
  optIns: { channel: string; purpose: string; active: number }[];
  activePushSubscriptions: number;
  queuedTotal: number;
}
function ChannelHealth() {
  const q = useQuery({
    queryKey: ['crm', 'channel-health'],
    queryFn: () => get<Health>('/admin/channel-health'),
  });
  return (
    <QueryBoundary q={q} rows={4}>
      {(h) => (
        <div className="space-y-5">
          <DataTable
            caption={`Delivery in the last ${h.windowHours} hours`}
            rows={h.channels}
            rowKey={(c) => c.channel}
            columns={[
              { key: 'c', header: 'Channel', cell: (c) => c.channel },
              { key: 's', header: 'Sent', cell: (c) => c.sent },
              { key: 'f', header: 'Failed', cell: (c) => c.failed },
              { key: 'k', header: 'Skipped', cell: (c) => c.skipped },
              { key: 'q', header: 'Queued', cell: (c) => c.queued },
              {
                key: 'r',
                header: 'Failure rate',
                cell: (c) =>
                  c.failureRate === null ? 'No traffic' : `${(c.failureRate * 100).toFixed(1)}%`,
              },
            ]}
          />
          <DataTable
            caption="Adapters"
            rows={h.adapters}
            rowKey={(a) => `${a.channel}-${a.provider}`}
            columns={[
              { key: 'c', header: 'Channel', cell: (a) => a.channel },
              {
                key: 'p',
                header: 'Provider',
                cell: (a) => <span className="font-mono text-xs">{a.provider}</span>,
              },
              {
                key: 's',
                header: 'State',
                cell: (a) =>
                  a.simulator ? (
                    <Badge tone="warning">Simulator (nothing real is delivered)</Badge>
                  ) : a.configured ? (
                    <Badge tone="success">Live adapter</Badge>
                  ) : (
                    <Badge>Not configured</Badge>
                  ),
              },
            ]}
          />
          <p className="text-sm text-muted">
            {h.activePushSubscriptions} active browser subscriptions · {h.queuedTotal} messages
            queued or held (marketing is held during quiet hours). Active opt-ins:{' '}
            {h.optIns.length
              ? h.optIns
                  .map((o) => `${o.channel} ${o.purpose.toLowerCase()} ${o.active}`)
                  .join(', ')
              : 'none'}
            .
          </p>
        </div>
      )}
    </QueryBoundary>
  );
}

export default function NotificationsPage() {
  const [tab, setTab] = useState<'templates' | 'logs' | 'health'>('templates');
  const [edit, setEdit] = useState<NotifTemplate | null>(null);
  const tpl = useQuery({ queryKey: keys.templates, queryFn: getTemplates });
  const { values, set, page } = useUrlFilters({ status: '', templateKey: '' });
  const logs = usePagedQuery<NotifLog>(
    ['crm', 'notif-logs'],
    '/admin/notification-logs',
    { ...values, page, pageSize: 25 },
    tab === 'logs',
  );
  return (
    <>
      <PageHeader title="Notifications" />
      <div role="tablist" className="mb-4 flex flex-wrap gap-2">
        {(['templates', 'logs', 'health'] as const).map((x) => (
          <Button
            key={x}
            role="tab"
            aria-selected={tab === x}
            size="sm"
            variant={tab === x ? 'primary' : 'outline'}
            onClick={() => setTab(x)}
          >
            {x === 'templates' ? 'Templates' : x === 'logs' ? 'Delivery logs' : 'Channel health'}
          </Button>
        ))}
      </div>
      {tab === 'health' ? (
        <ChannelHealth />
      ) : tab === 'templates' ? (
        <QueryBoundary q={tpl} rows={5}>
          {(ts) => (
            <>
              <Can perm="notifications:manage">
                <div className="mb-3">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-auto whitespace-normal py-2 text-left"
                    onClick={() => {
                      const base = ts.find((x) => x.channel === 'SMS') ?? ts[0];
                      if (base)
                        setEdit({
                          ...base,
                          id: 'new-wa',
                          channel: 'WHATSAPP',
                          subject: '',
                          version: 0,
                        });
                    }}
                  >
                    New WhatsApp template (from an SMS template)
                  </Button>
                </div>
              </Can>
              <DataTable
                caption="Notification templates"
                rows={ts}
                rowKey={(t) => t.id}
                columns={[
                  {
                    key: 'k',
                    header: 'Key',
                    cell: (t) => <span className="font-mono text-xs">{t.key}</span>,
                  },
                  { key: 'c', header: 'Channel', cell: (t) => t.channel },
                  { key: 'cat', header: 'Category', cell: (t) => t.category },
                  {
                    key: 'a',
                    header: 'State',
                    cell: (t) =>
                      t.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>,
                  },
                  { key: 'v', header: 'Version', cell: (t) => `v${t.version}` },
                  { key: 'u', header: 'Updated', cell: (t) => formatDate(t.updatedAt, true) },
                  {
                    key: 'e',
                    header: '',
                    cell: (t) => (
                      <Can perm="notifications:manage">
                        <Button size="sm" variant="outline" onClick={() => setEdit(t)}>
                          Edit
                        </Button>
                      </Can>
                    ),
                  },
                ]}
              />
            </>
          )}
        </QueryBoundary>
      ) : (
        <>
          <FilterRow>
            <FilterSelect
              label="Status"
              value={values.status}
              onChange={(v) => set({ status: v })}
              options={['QUEUED', 'SENT', 'FAILED', 'SKIPPED', 'DEAD']}
            />
            <FilterSelect
              label="Template"
              value={values.templateKey}
              onChange={(v) => set({ templateKey: v })}
              options={[...new Set((tpl.data ?? []).map((t) => t.key))]}
            />
          </FilterRow>
          <DataTable
            caption="Notification logs"
            loading={logs.isLoading}
            error={logs.error}
            onRetry={() => void logs.refetch()}
            rows={logs.data?.items}
            rowKey={(l) => l.id}
            columns={[
              {
                key: 't',
                header: 'Template',
                cell: (l) => <span className="font-mono text-xs">{l.templateKey}</span>,
              },
              { key: 'ch', header: 'Channel', cell: (l) => l.channel },
              {
                key: 'to',
                header: 'To',
                cell: (l) => <span className="font-mono text-xs">{l.toMasked}</span>,
              },
              { key: 's', header: 'Status', cell: (l) => <StatusBadge status={l.status} /> },
              { key: 'n', header: 'Detail', cell: (l) => l.error ?? l.skipReason ?? '—' },
              { key: 'at', header: 'Attempts', cell: (l) => l.attempts },
              { key: 'c', header: 'Created', cell: (l) => formatDate(l.createdAt, true) },
            ]}
          />
          {logs.data && (
            <Pagination
              page={logs.data.page}
              pageSize={logs.data.pageSize}
              total={logs.data.total}
              onPage={(p) => set({ page: String(p) })}
            />
          )}
        </>
      )}
      <Modal
        open={!!edit}
        onOpenChange={(o) => !o && setEdit(null)}
        side
        title={edit ? `${edit.key} (${edit.channel})` : ''}
      >
        {edit && <TemplateForm t={edit} onClose={() => setEdit(null)} />}
      </Modal>
    </>
  );
}
