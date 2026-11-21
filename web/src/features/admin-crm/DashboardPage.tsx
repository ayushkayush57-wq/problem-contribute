import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageHeader } from '@/components/admin/kit';
import { Badge, Card, Input } from '@/components/ui/primitives';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatNumber, formatPaiseCompact, titleCase } from '@/lib/formatting';
import { dashboardSummary } from './api';
import { AnimatedNumber, FilterRow, QueryBoundary, Section } from './shared';

type R = Record<string, unknown>;
const rec = (v: unknown): R | null => (v && typeof v === 'object' ? (v as R) : null);
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const nums = (v: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(rec(v) ?? {}).filter(([, x]) => typeof x === 'number'),
  ) as Record<string, number>;
const pct = (v: unknown) => (typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : 'n/a');

function Kpi({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number;
  hint?: string;
  tone?: 'danger';
}) {
  return (
    <Card className="relative h-full min-w-0 overflow-hidden p-4 transition-shadow hover:shadow-pop sm:p-5">
      <span
        aria-hidden
        className={`absolute inset-x-0 top-0 h-1 ${tone === 'danger' && value > 0 ? 'bg-danger' : 'bg-grad-brand'}`}
      />
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p
        className={`mt-1.5 font-display text-3xl font-extrabold tabular-nums ${tone === 'danger' && value > 0 ? 'text-danger' : 'text-ink'}`}
      >
        <AnimatedNumber value={value} />
      </p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );
}
function MapChart({ title, data }: { title: string; data: Record<string, number> }) {
  const rows = Object.entries(data)
    .map(([k, v]) => ({ name: titleCase(k), value: v }))
    .sort((a, b) => b.value - a.value);
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No data in this range.</p>
      ) : (
        <>
          <div className="h-56" role="img" aria-label={`${title} bar chart`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} layout="vertical" margin={{ left: 24 }}>
                <defs>
                  <linearGradient id="dash-bar" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="var(--brand-blue)" />
                    <stop offset="100%" stopColor="var(--brand-violet)" />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                  stroke="var(--border)"
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={130}
                  tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                  stroke="var(--border)"
                />
                <Tooltip
                  cursor={{ fill: 'var(--surface-blue)' }}
                  contentStyle={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: 12,
                    color: 'var(--text)',
                    fontSize: 12,
                    boxShadow: 'var(--shadow-card)',
                  }}
                  itemStyle={{ color: 'var(--text)' }}
                  labelStyle={{ color: 'var(--text)', fontWeight: 600 }}
                />
                <Bar
                  dataKey="value"
                  fill="url(#dash-bar)"
                  radius={[0, 6, 6, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="sr-only">
            <caption>{title}</caption>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <th>{r.name}</th>
                  <td>{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Section>
  );
}

export default function DashboardPage() {
  const { values, set } = useUrlFilters({ from: '', to: '', category: '', source: '' });
  const params: Record<string, string> = {};
  if (values.from) params.from = new Date(values.from).toISOString();
  if (values.to) params.to = new Date(`${values.to}T23:59:59`).toISOString();
  if (values.category) params.category = values.category;
  if (values.source) params.source = values.source;
  const q = useQuery({
    queryKey: ['crm', 'dashboard', params],
    queryFn: () => dashboardSummary(params),
  });
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Sections appear according to your permissions. Rates show n/a when there is no denominator."
      />
      <FilterRow>
        <label className="text-xs font-semibold text-muted">
          From
          <Input type="date" value={values.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="text-xs font-semibold text-muted">
          To
          <Input type="date" value={values.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        <label className="text-xs font-semibold text-muted">
          Category key
          <Input
            value={values.category}
            onChange={(e) => set({ category: e.target.value.trim() })}
            placeholder="e.g. personal_loan"
          />
        </label>
        <label className="text-xs font-semibold text-muted">
          Source
          <Input
            value={values.source}
            onChange={(e) => set({ source: e.target.value.trim() })}
            placeholder="e.g. WEB"
          />
        </label>
      </FilterRow>
      <QueryBoundary q={q} rows={6}>
        {(d) => {
          const gov = rec(d.governance),
            staff = rec(d.staff),
            sys = rec(d.system),
            cust = rec(d.customers),
            sec = rec(d.security),
            leads = rec(d.leads),
            apps = rec(d.applications),
            part = rec(d.partners),
            growth = rec(d.growth),
            fin = rec(d.finance),
            ops = rec(d.operations);
          const na = Array.isArray(d.notYetAvailable) ? (d.notYetAvailable as string[]) : [];
          const range = rec(d.range);
          return (
            <div className="space-y-6">
              {range && (
                <p className="text-xs text-muted">
                  Range: {String(range.from).slice(0, 10)} to {String(range.to).slice(0, 10)} (UTC)
                </p>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {gov && (
                  <Link
                    to="/admin/approvals"
                    className="block rounded-[var(--radius-card)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                  >
                    <Kpi
                      label="Pending approvals"
                      value={num(gov.pendingApprovals)}
                      hint="View approvals"
                      tone="danger"
                    />
                  </Link>
                )}
                {staff && (
                  <Kpi
                    label="Active staff"
                    value={num(staff.active)}
                    hint={`${num(staff.lockedNow)} locked · ${num(staff.activeSessions)} sessions`}
                  />
                )}
                {cust && (
                  <Kpi
                    label="Customers"
                    value={num(cust.total)}
                    hint={`${num(cust.newInRange)} new in range`}
                  />
                )}
                {leads && (
                  <Kpi
                    label="Leads"
                    value={num(leads.total)}
                    hint={`${num(leads.duplicates)} duplicates`}
                  />
                )}
                {leads && (
                  <Kpi
                    label="Awaiting assignment"
                    value={num(leads.awaitingAssignmentNow)}
                    hint="Right now, ignores filters"
                    tone="danger"
                  />
                )}
                {leads && <Kpi label="SLA breached" value={num(leads.slaBreached)} tone="danger" />}
                {sys && (
                  <Card className="h-full p-4 sm:p-5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Database
                    </p>
                    <p className="mt-2">
                      <Badge tone={sys.database === 'ok' ? 'success' : 'danger'}>
                        {sys.database === 'ok' ? 'OK' : 'Down'}
                      </Badge>
                    </p>
                  </Card>
                )}
                {gov && <Kpi label="Feature flags on" value={num(gov.featureFlagsEnabled)} />}
              </div>
              {leads && (
                <>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <MapChart title="Leads by status" data={nums(leads.byStatus)} />
                    <MapChart title="Leads by category" data={nums(leads.byCategory)} />
                  </div>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <MapChart title="Leads by source" data={nums(leads.bySource)} />
                    <Section title="Conversion rates">
                      <dl className="grid grid-cols-2 gap-4">
                        <div>
                          <dt className="text-xs text-muted">Lead to application</dt>
                          <dd className="font-display text-2xl font-extrabold tabular-nums text-ink">
                            {pct(leads.leadToApplicationRate)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted">Application to completion</dt>
                          <dd className="font-display text-2xl font-extrabold tabular-nums text-ink">
                            {pct(leads.applicationToCompletionRate)}
                          </dd>
                        </div>
                      </dl>
                    </Section>
                  </div>
                </>
              )}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {apps && <MapChart title="Applications by status" data={nums(apps.byStatus)} />}
                {part && (
                  <>
                    <MapChart title="Partner submissions" data={nums(part.submissionsByStatus)} />
                    <Section title="Partner delivery time">
                      <p className="text-sm">
                        p50{' '}
                        {part.deliverySecondsP50 == null
                          ? 'n/a'
                          : `${num(part.deliverySecondsP50)}s`}{' '}
                        · p95{' '}
                        {part.deliverySecondsP95 == null
                          ? 'n/a'
                          : `${num(part.deliverySecondsP95)}s`}
                      </p>
                    </Section>
                  </>
                )}
                {ops && (
                  <>
                    <MapChart title="Integration health" data={nums(ops.integrationHealth)} />
                    <MapChart
                      title="Background job failures"
                      data={nums(ops.backgroundJobFailures)}
                    />
                  </>
                )}
              </div>
              {growth && (
                <Section title="Growth">
                  <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    {(
                      [
                        ['Valid clicks', rec(growth.clicks)?.valid],
                        ['Suspected bot', rec(growth.clicks)?.suspectedBot],
                        ['Attributed leads', growth.attributedLeads],
                        ['Reversed', growth.reversed],
                        ['Rejected', growth.rejected],
                      ] as [string, unknown][]
                    ).map(([l, v]) => (
                      <div key={l}>
                        <dt className="text-xs text-muted">{l}</dt>
                        <dd className="font-display text-xl font-extrabold tabular-nums text-ink">
                          {formatNumber(num(v))}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Section>
              )}
              {fin && (
                <Section title="Finance">
                  <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    {(
                      [
                        ['Estimated', fin.estimatedMinor],
                        ['Confirmed (held)', fin.confirmedHeldMinor],
                        ['Payable', fin.payableMinor],
                        ['Payouts in flight', fin.payoutsInFlightMinor],
                        ['Paid', fin.paidMinor],
                      ] as [string, unknown][]
                    ).map(([l, v]) => (
                      <div key={l}>
                        <dt className="text-xs text-muted">{l}</dt>
                        <dd className="font-display text-xl font-extrabold tabular-nums text-ink">
                          {formatPaiseCompact(typeof v === 'string' ? v : null)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Section>
              )}
              {sec && (
                <Section title="Security (range)">
                  <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    {Object.entries(sec).map(([k, v]) => (
                      <div key={k}>
                        <dt className="text-xs text-muted">
                          {titleCase(k.replace(/([A-Z])/g, '_$1'))}
                        </dt>
                        <dd className="font-display text-xl font-extrabold tabular-nums text-ink">
                          {formatNumber(num(v))}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Section>
              )}
              {na.length > 0 && (
                <p className="text-xs text-muted">Not yet available: {na.join(', ')}</p>
              )}
            </div>
          );
        }}
      </QueryBoundary>
    </>
  );
}
