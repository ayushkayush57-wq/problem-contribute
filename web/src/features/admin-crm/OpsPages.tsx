import { useQuery } from '@tanstack/react-query';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  StatusBadge,
} from '@/components/admin/kit';
import { Badge } from '@/components/ui/primitives';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate, titleCase } from '@/lib/formatting';
import { integrationHealth, systemStatus } from './api';
import { FilterRow, QueryBoundary, Section } from './shared';
import type { WebhookEvent } from './types';

export function IntegrationsPage() {
  const h = useQuery({ queryKey: ['crm', 'integ-health'], queryFn: integrationHealth });
  const { values, set, page } = useUrlFilters({ source: '', result: '' });
  const ev = usePagedQuery<WebhookEvent>(['crm', 'webhooks'], '/admin/webhook-events', {
    ...values,
    page,
    pageSize: 50,
  });
  return (
    <>
      <PageHeader
        title="Integrations & webhooks"
        description="Health is based on the last 24 hours of deliveries (healthy at 95% or more, degraded at 70% or more)."
      />
      <div className="space-y-6">
        <Section title="Integration health">
          <QueryBoundary q={h}>
            {(rows) => (
              <DataTable
                caption="Integration health"
                rows={rows}
                rowKey={(r) => `${r.partner.id}-${r.kind}`}
                columns={[
                  {
                    key: 'p',
                    header: 'Partner',
                    cell: (r) => (
                      <span className="font-semibold">
                        {r.partner.name}
                        <span className="block font-mono text-xs font-normal text-muted">
                          {r.partner.publicId}
                        </span>
                      </span>
                    ),
                  },
                  { key: 'k', header: 'Kind / adapter', cell: (r) => `${r.kind} · ${r.adapter}` },
                  {
                    key: 'm',
                    header: 'Mode',
                    cell: (r) => (
                      <Badge tone={r.mode === 'LIVE' ? 'danger' : 'neutral'}>{r.mode}</Badge>
                    ),
                  },
                  { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
                  {
                    key: 'd',
                    header: '24h delivered / failed',
                    cell: (r) =>
                      `${r.last24h.delivered} / ${r.last24h.failed}${r.last24h.successRate == null ? '' : ` (${(r.last24h.successRate * 100).toFixed(0)}%)`}`,
                  },
                  {
                    key: 'l',
                    header: 'Last success',
                    cell: (r) => formatDate(r.lastSuccessAt, true),
                  },
                  {
                    key: 'w',
                    header: 'Warnings',
                    cell: (r) =>
                      r.warnings.length ? (
                        <ul className="list-disc pl-4 text-xs">
                          {r.warnings.map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      ) : (
                        '—'
                      ),
                  },
                ]}
              />
            )}
          </QueryBoundary>
        </Section>
        <Section title="Webhook events">
          <FilterRow>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted">
              Source prefix
              <input
                value={values.source}
                maxLength={40}
                onChange={(e) => set({ source: e.target.value.trim() })}
                placeholder="partner: or payments:"
                className="h-11 rounded-xl border border-line bg-surface px-3 text-sm"
              />
            </label>
            <FilterSelect
              label="Result"
              value={values.result}
              onChange={(v) => set({ result: v })}
              options={['APPLIED', 'STALE', 'IGNORED', 'REJECTED', 'DUPLICATE']}
            />
          </FilterRow>
          <DataTable
            caption="Webhook events"
            loading={ev.isLoading}
            error={ev.error}
            onRetry={() => void ev.refetch()}
            rows={ev.data?.items}
            rowKey={(e) => e.id}
            columns={[
              { key: 's', header: 'Source', cell: (e) => e.source },
              { key: 't', header: 'Type', cell: (e) => e.type },
              {
                key: 'i',
                header: 'Event id',
                cell: (e) => <span className="font-mono text-xs">{e.eventId}</span>,
              },
              {
                key: 'sig',
                header: 'Signature',
                cell: (e) =>
                  e.signatureOk ? (
                    <Badge tone="success">Valid</Badge>
                  ) : (
                    <Badge tone="danger">Invalid</Badge>
                  ),
              },
              {
                key: 'r',
                header: 'Result',
                cell: (e) =>
                  e.result ? <StatusBadge status={e.result} /> : <Badge>Unprocessed</Badge>,
              },
              { key: 'at', header: 'Received', cell: (e) => formatDate(e.receivedAt, true) },
            ]}
          />
          {ev.data && (
            <Pagination
              page={ev.data.page}
              pageSize={ev.data.pageSize}
              total={ev.data.total}
              onPage={(p) => set({ page: String(p) })}
            />
          )}
        </Section>
      </div>
    </>
  );
}

export function SystemPage() {
  const q = useQuery({
    queryKey: ['crm', 'system'],
    queryFn: systemStatus,
    refetchInterval: 30_000,
  });
  return (
    <>
      <PageHeader title="System status" description="Refreshes every 30 seconds." />
      <QueryBoundary q={q} rows={5}>
        {(s) => (
          <div className="space-y-5">
            <Section title="Production readiness">
              <p className="text-sm">
                <Badge tone={s.productionReadiness.ok ? 'success' : 'warning'}>
                  {s.productionReadiness.ok ? 'Ready' : 'Needs attention'}
                </Badge>{' '}
                Environment: {s.productionReadiness.environment}
              </p>
              {s.productionReadiness.warnings.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-sm">
                  {s.productionReadiness.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
            </Section>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <Section title="Core">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted">Database</dt>
                    <dd>
                      <Badge tone={s.database === 'ok' ? 'success' : 'danger'}>
                        {s.database === 'ok' ? 'OK' : 'Down'}
                      </Badge>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Webhook problems (1h)</dt>
                    <dd className="font-bold">{s.webhooks.problemsLastHour}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Click buffer pending / dropped</dt>
                    <dd className="font-bold">
                      {s.clickBuffer.pending} / {s.clickBuffer.dropped}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Worker on this node</dt>
                    <dd>{s.queue.workerEnabledHere ? 'Yes' : 'No'}</dd>
                  </div>
                </dl>
              </Section>
              <Section title="Job queue">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  {Object.entries(s.queue)
                    .filter(([, v]) => typeof v === 'number')
                    .map(([k, v]) => (
                      <div key={k}>
                        <dt className="text-xs text-muted">
                          {titleCase(/^[A-Z_]+$/.test(k) ? k : k.replace(/([A-Z])/g, '_$1'))}
                        </dt>
                        <dd className="font-bold">{String(v)}</dd>
                      </div>
                    ))}
                </dl>
              </Section>
              <Section title="Notifications (24h)">
                <dl className="grid grid-cols-3 gap-3 text-sm">
                  {Object.entries(s.notifications24h).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-muted">{titleCase(k)}</dt>
                      <dd className="font-bold">{v}</dd>
                    </div>
                  ))}
                </dl>
              </Section>
              <Section title="Adapters">
                <ul className="space-y-1 text-sm">
                  {s.adapters.map((a) => (
                    <li key={a.kind}>
                      {a.kind}: {a.provider}{' '}
                      {a.simulator && <Badge tone="warning">Simulator</Badge>}
                    </li>
                  ))}
                </ul>
              </Section>
            </div>
          </div>
        )}
      </QueryBoundary>
    </>
  );
}
