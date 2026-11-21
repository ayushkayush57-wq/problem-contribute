import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DataTable, FilterSelect, PageHeader } from '@/components/admin/kit';
import { Card, EmptyState, Input } from '@/components/ui/primitives';
import { useUrlFilters } from '@/lib/api/hooks';
import { titleCase } from '@/lib/formatting';
import { getReport, listReports } from './api';
import { FilterRow, Pre, QueryBoundary, Section } from './shared';

export function ReportsListPage() {
  const q = useQuery({ queryKey: ['crm', 'reports'], queryFn: listReports });
  return (
    <>
      <PageHeader
        title="Reports"
        description="Daily rollups refresh about every 15 minutes (UTC days)."
      />
      <QueryBoundary q={q}>
        {(names) =>
          names.length === 0 ? (
            <EmptyState title="No reports" />
          ) : (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {names.map((n) => (
                <li key={n}>
                  <Link to={`/admin/reports/${n}`} className="block">
                    <Card className="p-4 font-semibold text-ink hover:bg-surface-blue/60">
                      {titleCase(n.replace(/-/g, '_'))}
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </QueryBoundary>
    </>
  );
}

type Row = Record<string, unknown>;
const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const cell = (v: unknown) =>
  v === null || v === undefined
    ? '—'
    : typeof v === 'number'
      ? Number.isInteger(v)
        ? v.toLocaleString('en-IN')
        : v.toFixed(3)
      : String(v);

function AutoTable({ rows, caption }: { rows: Row[]; caption: string }) {
  const cols = rows[0] ? Object.keys(rows[0]) : [];
  return (
    <DataTable
      caption={caption}
      rows={rows}
      rowKey={(r) => JSON.stringify(r)}
      columns={cols.map((k) => ({
        key: k,
        header: titleCase(k.replace(/([A-Z])/g, '_$1')),
        cell: (r: Row) => cell(r[k]),
        align: typeof rows[0]?.[k] === 'number' ? ('right' as const) : undefined,
      }))}
    />
  );
}
function Chart({
  rows,
  x,
  ys,
  kind = 'bar',
}: {
  rows: Row[];
  x: string;
  ys: string[];
  kind?: 'bar' | 'line';
}) {
  if (!rows.length) return null;
  const C = kind === 'line' ? LineChart : BarChart;
  const colors = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed'];
  return (
    <div className="h-64" role="img" aria-label={`Chart of ${ys.join(', ')} by ${x}`}>
      <ResponsiveContainer width="100%" height="100%">
        <C data={rows}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey={x} tick={{ fontSize: 11 }} />
          <YAxis allowDecimals={false} />
          <Tooltip />
          <Legend />
          {ys.map((y, i) =>
            kind === 'line' ? (
              <Line
                key={y}
                dataKey={y}
                stroke={colors[i % 5]}
                dot={false}
                isAnimationActive={false}
              />
            ) : (
              <Bar key={y} dataKey={y} fill={colors[i % 5]} isAnimationActive={false} />
            ),
          )}
        </C>
      </ResponsiveContainer>
    </div>
  );
}

export function ReportDetailPage() {
  const { name = '' } = useParams();
  const { values, set } = useUrlFilters({ from: '', to: '', groupBy: '' });
  const params: Record<string, string> = {};
  if (values.from) params.from = new Date(values.from).toISOString();
  if (values.to) params.to = new Date(`${values.to}T23:59:59`).toISOString();
  if (name === 'leads' && values.groupBy) params.groupBy = values.groupBy;
  const q = useQuery({
    queryKey: ['crm', 'report', name, params],
    queryFn: () => getReport(name, params),
  });
  return (
    <>
      <PageHeader
        title={titleCase(name.replace(/-/g, '_'))}
        breadcrumbs={[{ label: 'Reports', to: '/admin/reports' }, { label: name }]}
        description="Default range is the last 30 days; maximum 92 days."
      />
      <FilterRow>
        <label className="text-xs font-medium text-muted">
          From
          <Input type="date" value={values.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="text-xs font-medium text-muted">
          To
          <Input type="date" value={values.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        {name === 'leads' && (
          <FilterSelect
            label="Group by"
            value={values.groupBy}
            onChange={(v) => set({ groupBy: v })}
            options={['day', 'category', 'source']}
            all="Day (default)"
          />
        )}
      </FilterRow>
      <QueryBoundary q={q} rows={5}>
        {(r) => {
          const rows = rowsOf(r.rows);
          const defs = r.definitions as { note?: string } | undefined;
          return (
            <div className="space-y-5">
              {defs?.note && <p className="text-xs text-muted">{defs.note}</p>}
              {name === 'leads' && (
                <>
                  <Section title="Created / duplicates / SLA breached">
                    <Chart
                      rows={rows}
                      x="key"
                      ys={['created', 'duplicates', 'slaBreached']}
                      kind={values.groupBy && values.groupBy !== 'day' ? 'bar' : 'line'}
                    />
                  </Section>
                  <FunnelAndRates r={r} />
                  <AutoTable rows={rows} caption="Leads report rows" />
                </>
              )}
              {name === 'partners' && (
                <>
                  <Section title="Submitted vs accepted">
                    <Chart
                      rows={rows}
                      x="partner"
                      ys={['submitted', 'delivered', 'accepted', 'rejected', 'failed']}
                    />
                  </Section>
                  <AutoTable rows={rows} caption="Partner report" />
                </>
              )}
              {(name === 'publishers' || name === 'campaigns') && (
                <>
                  <Section title="Funnel by row">
                    <Chart
                      rows={[...rows]
                        .sort((a, b) => Number(b.validClicks ?? 0) - Number(a.validClicks ?? 0))
                        .slice(0, 15)}
                      x="label"
                      ys={['validClicks', 'attributedLeads', 'qualifiedLeads', 'disbursedOrIssued']}
                    />
                  </Section>
                  <AutoTable rows={rows} caption={`${name} report`} />
                </>
              )}
              {name === 'traffic-quality' && (
                <>
                  <Section title="Valid vs suspected bot">
                    <Chart rows={rows} x="campaignId" ys={['valid', 'suspectedBot']} />
                  </Section>
                  <AutoTable rows={rows} caption="Traffic quality" />
                </>
              )}
              {name === 'sla' && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {(['leads', 'support'] as const).map((k) => (
                    <Section key={k} title={`${titleCase(k)} SLA`}>
                      <dl className="grid grid-cols-2 gap-3">
                        {Object.entries((r[k] as Row | undefined) ?? {}).map(([a, b]) => (
                          <div key={a}>
                            <dt className="text-xs text-muted">
                              {titleCase(a.replace(/([A-Z])/g, '_$1'))}
                            </dt>
                            <dd className="text-lg font-bold">{cell(b)}</dd>
                          </div>
                        ))}
                      </dl>
                    </Section>
                  ))}
                </div>
              )}
              {name === 'operations' &&
                (['jobs', 'webhooks', 'notifications', 'deadLetters'] as const).map((k) => (
                  <Section key={k} title={titleCase(k.replace(/([A-Z])/g, '_$1'))}>
                    {rowsOf(r[k]).length ? (
                      <AutoTable rows={rowsOf(r[k])} caption={k} />
                    ) : (
                      <p className="text-sm text-muted">Nothing to show.</p>
                    )}
                  </Section>
                ))}
              {![
                'leads',
                'partners',
                'publishers',
                'campaigns',
                'traffic-quality',
                'sla',
                'operations',
              ].includes(name) && <Pre value={r} />}
            </div>
          );
        }}
      </QueryBoundary>
    </>
  );
}
function FunnelAndRates({ r }: { r: Row }) {
  const f = r.funnel as Row | undefined;
  const rates = r.rates as Row | undefined;
  if (!f) return null;
  const data = ['leads', 'contacted', 'withPartner', 'converted', 'lost'].map((k) => ({
    stage: k,
    count: Number(f[k] ?? 0),
  }));
  return (
    <Section title="Funnel (cohort created in range)">
      <Chart rows={data} x="stage" ys={['count']} />
      {rates && (
        <p className="mt-2 text-sm text-muted">
          Lead to application:{' '}
          {rates.leadToApplication == null
            ? 'n/a'
            : `${(Number(rates.leadToApplication) * 100).toFixed(1)}%`}{' '}
          · Application to completion:{' '}
          {rates.applicationToCompletion == null
            ? 'n/a'
            : `${(Number(rates.applicationToCompletion) * 100).toFixed(1)}%`}
        </p>
      )}
    </Section>
  );
}
