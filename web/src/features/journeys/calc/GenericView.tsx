import { Info } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Area, AreaChart } from 'recharts';
import { formatPaise, formatPaiseCompact } from '@/lib/formatting';
import { useI18n } from '@/lib/i18n/I18nProvider';
import type { Metric, ViewChart, ViewResult, ViewStat, ViewTable } from './api';
import { Money } from './ui';

const SERIES_COLORS = ['#2250f4', '#12c98e', '#6d5efc', '#b54708'];

export function formatMetric(m: Metric): string {
  switch (m.kind) {
    case 'money': return formatPaise(m.minor);
    case 'percentBps': return `${(m.bps / 100).toFixed(2)}%`;
    case 'months': return `${m.n} month${m.n === 1 ? '' : 's'}`;
    case 'number': return `${m.n.toLocaleString('en-IN')}${m.suffix ?? ''}`;
    case 'text': return m.text;
  }
}
const MetricValue = ({ m }: { m: Metric }) => (m.kind === 'money' ? <Money paise={m.minor} /> : <>{formatMetric(m)}</>);

function Stat({ s, big }: { s: ViewStat; big?: boolean }) {
  return (
    big ? (
      <div className="relative overflow-hidden rounded-2xl bg-grad-hero p-5 text-white shadow-pop">
        <span aria-hidden className="pointer-events-none absolute -right-8 -top-8 size-32 rounded-full bg-white/10 blur-2xl" />
        <p className="relative text-xs font-semibold uppercase tracking-wider text-white/80">{s.label}</p>
        <p className="relative mt-1 font-display text-4xl font-extrabold text-white sm:text-5xl"><MetricValue m={s.value} /></p>
      </div>
    ) : (
      <div className="rounded-2xl border border-line bg-surface-alt p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{s.label}</p>
        <p className="mt-1 font-display text-xl font-bold text-navy dark:text-white"><MetricValue m={s.value} /></p>
      </div>
    )
  );
}

function Chart({ c }: { c: ViewChart }) {
  const fmt = (v: unknown) => (c.money ? formatPaise(Number(v)) : String(v));
  const common = (
    <>
      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
      <XAxis dataKey={c.xKey} tick={{ fontSize: 11 }} />
      <YAxis tickFormatter={(v) => (c.money ? formatPaiseCompact(Number(v)) : String(v))} width={64} tick={{ fontSize: 11 }} />
      <Tooltip formatter={(v) => fmt(v)} />
      {c.series.length > 1 && <Legend />}
    </>
  );
  const label = `${c.title}. ${c.data.slice(0, 6).map((d) => `${d[c.xKey]}: ${c.series.map((s) => `${s.label} ${fmt(d[s.key])}`).join(', ')}`).join('; ')}.`;
  return (
    <figure className="mt-4">
      <figcaption className="mb-1 text-sm font-semibold text-navy">{c.title}</figcaption>
      <div className="h-56 sm:h-64" role="img" aria-label={label}>
        <ResponsiveContainer>
          {c.type === 'line' ? (
            <LineChart data={c.data} margin={{ left: 0, right: 8 }}>{common}{c.series.map((s, i) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={SERIES_COLORS[i % 4]} dot={false} strokeWidth={2} isAnimationActive={false} />)}</LineChart>
          ) : c.type === 'area' ? (
            <AreaChart data={c.data} margin={{ left: 0, right: 8 }}>{common}{c.series.map((s, i) => <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={SERIES_COLORS[i % 4]} fill={SERIES_COLORS[i % 4]} fillOpacity={0.15} isAnimationActive={false} />)}</AreaChart>
          ) : (
            <BarChart data={c.data} margin={{ left: 0, right: 8 }}>{common}{c.series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={SERIES_COLORS[i % 4]} isAnimationActive={false} stackId={c.series.length > 1 ? 'a' : undefined} />)}</BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

function Table({ t }: { t: ViewTable }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-line">
      <table className="w-full min-w-[28rem] text-right text-sm tabular-nums">
        <caption className="sr-only">{t.title}</caption>
        <thead className="bg-surface-blue text-xs text-muted"><tr>{t.columns.map((c, i) => <th key={c.key} scope="col" className={i === 0 ? 'p-2 text-left' : 'p-2'}>{c.label}</th>)}</tr></thead>
        <tbody>{t.rows.map((r, ri) => (
          <tr key={ri} className="border-t border-line">{t.columns.map((c, i) => i === 0
            ? <th key={c.key} scope="row" className="p-2 text-left font-medium">{String(r[c.key])}</th>
            : <td key={c.key} className="p-2">{c.money ? formatPaise(Number(r[c.key])) : String(r[c.key])}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** One renderer for every server-driven calculator result. All numbers come from the API; nothing is computed here. */
export function GenericView({ r }: { r: ViewResult }) {
  const { t } = useI18n();
  const v = r.view;
  return (
    <>
      <Stat s={v.headline} big />
      {v.stats.length > 0 && <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">{v.stats.map((s) => <Stat key={s.label} s={s} />)}</div>}
      {v.verdict && <p className="mt-3 rounded-lg bg-surface-blue p-3 text-sm text-ink" role="status">{v.verdict}</p>}
      {v.chart && <Chart c={v.chart} />}
      {v.table && <Table t={v.table} />}
      <div className="mt-5 space-y-3 border-t border-line pt-4 text-xs text-muted">
        {r.assumptions.length > 0 && <div><p className="font-semibold text-navy">{t('calc.assumptions')}</p><ul className="mt-1 list-disc space-y-0.5 pl-5">{r.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></div>}
        <p className="flex gap-2"><Info className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{r.disclaimer}</span></p>
        <p>{t('calc.version')}: {r.version}</p>
      </div>
    </>
  );
}
