import { useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowRight, Info } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatPaise, formatPaiseCompact } from '@/lib/formatting';
import { useCalculation, useLimits, type AffordabilityResult, type BalanceTransferResult, type EmiResult, type ScheduleResult, type TermCoverResult } from './api';
import { calcBySlug, defaultValues, type CalcDef, type Values } from './defs';
import { Money, NumberSlider } from './ui';

const C = { brand: '#0866d9', accent: '#20c77a', navy: '#102747', warn: '#b54708' };

function Stat({ label, children, big }: { label: string; children: React.ReactNode; big?: boolean }) {
  return <div className="rounded-xl bg-surface-blue p-4"><p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p><p className={big ? 'mt-1 text-3xl font-extrabold text-navy' : 'mt-1 text-xl font-bold text-navy'}>{children}</p></div>;
}
function Notes({ version, disclaimer, assumptions }: { version: string; disclaimer: string; assumptions?: string[] }) {
  return (
    <div className="mt-5 space-y-3 border-t border-line pt-4 text-xs text-muted">
      {assumptions && assumptions.length > 0 && <div><p className="font-semibold text-navy">Assumptions</p><ul className="mt-1 list-disc space-y-0.5 pl-5">{assumptions.map((a) => <li key={a}>{a}</li>)}</ul></div>}
      <p className="flex gap-2"><Info className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{disclaimer}</span></p>
      <p>Calculation version: {version}</p>
    </div>
  );
}
function LoansCta() {
  return (
    <div className="mt-5 rounded-xl border border-line p-4">
      <p className="text-sm text-ink">These figures are illustrative arithmetic, not an offer, quote or approval. Lenders decide eligibility and final terms.</p>
      <Button asChild className="mt-3"><Link to="/loans">See loans you may qualify for <ArrowRight className="size-4" aria-hidden /></Link></Button>
    </div>
  );
}

function EmiView({ r }: { r: EmiResult }) {
  const principal = r.totalPayableMinor - r.totalInterestMinor;
  const data = [{ name: 'Principal', value: principal, fill: C.brand }, { name: 'Interest', value: r.totalInterestMinor, fill: C.accent }];
  return (
    <>
      <Stat label="Monthly EMI" big><Money paise={r.emiMinor} /></Stat>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Stat label="Total interest"><Money paise={r.totalInterestMinor} /></Stat><Stat label="Total payable"><Money paise={r.totalPayableMinor} /></Stat></div>
      <div className="mt-4 h-56" role="img" aria-label={`Of ${formatPaise(r.totalPayableMinor)} payable, ${formatPaise(principal)} is principal and ${formatPaise(r.totalInterestMinor)} is interest.`}>
        <ResponsiveContainer><PieChart><Pie data={data} dataKey="value" nameKey="name" innerRadius="60%" outerRadius="85%" paddingAngle={2} isAnimationActive={false}>{data.map((d) => <Cell key={d.name} fill={d.fill} />)}</Pie><Tooltip formatter={(v) => formatPaise(Number(v))} /><Legend /></PieChart></ResponsiveContainer>
      </div>
      <Notes version={r.version} disclaimer={r.disclaimer} />
    </>
  );
}

function ScheduleView({ r }: { r: ScheduleResult }) {
  const [shown, setShown] = useState(12);
  const chart = useMemo(() => r.rows.map((x) => ({ month: x.month, balance: x.closingBalanceMinor, principal: x.principalMinor, interest: x.interestMinor })), [r.rows]);
  return (
    <>
      <Stat label="Monthly EMI" big><Money paise={r.emiMinor} /></Stat>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Stat label="Total interest"><Money paise={r.totalInterestMinor} /></Stat><Stat label="Total payable"><Money paise={r.totalPayableMinor} /></Stat></div>
      <div className="mt-4 h-64" role="img" aria-label="Chart of outstanding balance reducing month by month; the schedule table below has the exact figures.">
        <ResponsiveContainer><AreaChart data={chart} margin={{ left: 0, right: 8 }}><CartesianGrid strokeDasharray="3 3" stroke="#e4eaf2" /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tickFormatter={(v) => formatPaiseCompact(Number(v))} width={64} tick={{ fontSize: 11 }} /><Tooltip formatter={(v) => formatPaise(Number(v))} labelFormatter={(m) => `Month ${m}`} /><Legend />
          <Area type="monotone" dataKey="balance" name="Closing balance" stroke={C.brand} fill={C.brand} fillOpacity={0.15} isAnimationActive={false} /></AreaChart></ResponsiveContainer>
      </div>
      <div className="mt-4 max-h-96 overflow-auto rounded-xl border border-line">
        <table className="w-full text-right text-sm tabular-nums">
          <caption className="sr-only">Repayment schedule</caption>
          <thead className="sticky top-0 bg-surface-blue text-xs text-muted"><tr><th scope="col" className="p-2 text-left">Month</th><th scope="col" className="p-2">EMI</th><th scope="col" className="p-2">Principal</th><th scope="col" className="p-2">Interest</th><th scope="col" className="p-2">Balance</th></tr></thead>
          <tbody>{r.rows.slice(0, shown).map((x) => <tr key={x.month} className="border-t border-line"><th scope="row" className="p-2 text-left font-medium">{x.month}</th><td className="p-2">{formatPaise(x.emiMinor, { decimals: true })}</td><td className="p-2">{formatPaise(x.principalMinor, { decimals: true })}</td><td className="p-2">{formatPaise(x.interestMinor, { decimals: true })}</td><td className="p-2">{formatPaise(x.closingBalanceMinor, { decimals: true })}</td></tr>)}</tbody>
        </table>
      </div>
      {shown < r.rows.length && <div className="mt-2 flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => setShown((s) => s + 24)}>Show 24 more</Button><Button variant="ghost" size="sm" onClick={() => setShown(r.rows.length)}>Show all {r.rows.length} months</Button></div>}
      <Notes version={r.version} disclaimer={r.disclaimer} />
    </>
  );
}

function AffordView({ r }: { r: AffordabilityResult }) {
  return (
    <>
      <Stat label="Estimated maximum loan amount" big><Money paise={r.maxPrincipalMinor} /></Stat>
      <div className="mt-3"><Stat label="Estimated maximum monthly EMI"><Money paise={r.maxEmiMinor} /></Stat></div>
      {r.maxEmiMinor === 0 && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-warning">With these inputs there is no headroom for a new EMI.</p>}
      <Notes version={r.version} disclaimer={r.disclaimer} assumptions={r.assumptions} />
    </>
  );
}

function BtView({ r }: { r: BalanceTransferResult }) {
  const data = [{ name: 'Current loan', total: r.currentTotalPayableMinor }, { name: 'New loan + costs', total: r.newTotalPayableMinor + r.transferCostsMinor }];
  const saving = r.netSavingsMinor >= 0;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2"><Stat label="Current EMI"><Money paise={r.currentEmiMinor} /></Stat><Stat label="New EMI"><Money paise={r.newEmiMinor} /></Stat></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Stat label="Current total payable"><Money paise={r.currentTotalPayableMinor} /></Stat><Stat label="New total payable"><Money paise={r.newTotalPayableMinor} /></Stat></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Stat label="Transfer costs"><Money paise={r.transferCostsMinor} /></Stat><Stat label={saving ? 'Net difference (lower cost)' : 'Net difference (higher cost)'} big><Money paise={Math.abs(r.netSavingsMinor)} /></Stat></div>
      <p className="mt-3 rounded-lg bg-surface-blue p-3 text-sm" role="status">{r.worthConsidering ? 'On these inputs, a balance transfer may be worth considering.' : 'On these inputs, a balance transfer does not appear to lower your total cost.'}</p>
      <div className="mt-4 h-52" role="img" aria-label={`Total cost: current loan ${formatPaise(data[0]!.total)}, new loan with costs ${formatPaise(data[1]!.total)}.`}>
        <ResponsiveContainer><BarChart data={data}><CartesianGrid strokeDasharray="3 3" stroke="#e4eaf2" /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tickFormatter={(v) => formatPaiseCompact(Number(v))} width={64} tick={{ fontSize: 11 }} /><Tooltip formatter={(v) => formatPaise(Number(v))} /><Bar dataKey="total" name="Total cost" isAnimationActive={false}>{data.map((d, i) => <Cell key={d.name} fill={i === 0 ? C.navy : C.brand} />)}</Bar></BarChart></ResponsiveContainer>
      </div>
      <Notes version={r.version} disclaimer={r.disclaimer} assumptions={r.assumptions} />
    </>
  );
}

function TermView({ r }: { r: TermCoverResult }) {
  return (
    <>
      <Stat label="Suggested life cover (rule-of-thumb)" big><Money paise={r.suggestedCoverMinor} /></Stat>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Stat label="Income multiple used">{r.incomeMultipleUsed}×</Stat><Stat label="Years to retirement">{r.yearsToRetirement}</Stat></div>
      <div className="mt-4 rounded-xl border border-line bg-amber-50 p-4 text-sm text-ink">
        <p className="font-semibold text-navy">What this is not</p>
        <p className="mt-1">This is a cover estimate only. Insurance premiums cannot be calculated here: a premium depends on the insurer’s underwriting and must come from an insurer-issued quote.</p>
      </div>
      <Notes version={r.version} disclaimer={r.disclaimer} assumptions={r.assumptions} />
    </>
  );
}

function ResultView({ slug, data }: { slug: CalcDef['slug']; data: unknown }) {
  switch (slug) {
    case 'emi': return <EmiView r={data as EmiResult} />;
    case 'repayment-schedule': return <ScheduleView r={data as ScheduleResult} />;
    case 'affordability': return <AffordView r={data as AffordabilityResult} />;
    case 'balance-transfer': return <BtView r={data as BalanceTransferResult} />;
    case 'term-cover': return <TermView r={data as TermCoverResult} />;
  }
}

export default function CalculatorPage() {
  const { slug } = useParams();
  const def = slug ? calcBySlug(slug) : undefined;
  if (!def) return <Navigate to="/calculators" replace />;
  return <Inner key={def.slug} def={def} />;
}

function Inner({ def }: { def: CalcDef }) {
  const limits = useLimits();
  const fields = useMemo(() => def.fields(limits), [def, limits]);
  const [values, setValues] = useState<Values>(() => defaultValues(def.fields(limits)));
  const built = useMemo(() => def.build(values, limits), [def, values, limits]);
  const { data, error, loading } = useCalculation<unknown>(def.path, built.body);
  const set = (k: string, v: number | null) => setValues((s) => ({ ...s, [k]: v }));
  const formErrors = Object.entries(built.errors).filter(([k]) => !fields.some((f) => f.key === k));

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Helmet><title>{`${def.title} · Fincaploan`}</title><meta name="description" content={def.blurb} /></Helmet>
      <nav aria-label="Breadcrumb" className="mb-3 text-xs text-muted"><Link className="hover:underline" to="/calculators">Calculators</Link> / {def.title}</nav>
      <h1 className="text-3xl font-extrabold">{def.title}</h1>
      <p className="mt-2 max-w-2xl text-muted">{def.blurb}</p>
      <div className="mt-6 grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Card className="space-y-5 p-5 sm:p-6">
          {fields.map((f) => f.optional ? (
            <div key={f.key} className="space-y-3">
              <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" className="mt-1" checked={values[f.key] !== null && values[f.key] !== undefined} onChange={(e) => set(f.key, e.target.checked ? f.defaultValue : null)} />{f.optionalLabel ?? f.label}</label>
              {values[f.key] !== null && values[f.key] !== undefined && <NumberSlider field={f} value={values[f.key] ?? null} onChange={(v) => set(f.key, v)} />}
            </div>
          ) : <NumberSlider key={f.key} field={f} value={values[f.key] ?? null} onChange={(v) => set(f.key, v)} />)}
          {formErrors.map(([k, m]) => <p key={k} role="alert" className="text-sm text-danger">{m}</p>)}
        </Card>
        <Card className="p-5 sm:p-6" aria-live="polite" aria-busy={loading}>
          <h2 className="mb-3 text-lg font-bold">Result</h2>
          {error ? <ErrorState compact error={error} />
            : built.body === null ? <p className="text-sm text-muted">Fix the highlighted inputs to see a result.</p>
            : data ? <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}><ResultView slug={def.slug} data={data} /><LoansCta /></div>
            : <div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-40" /></div>}
        </Card>
      </div>
    </div>
  );
}
