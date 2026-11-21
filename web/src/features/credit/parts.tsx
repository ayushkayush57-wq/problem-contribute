import { useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Bell, FlaskConical } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Skeleton, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import { cq, getAlerts, getHistory, getPlan, readAlert, scheduleReminder, simulate } from './api';
import { ALERT_COPY, arcPath, BAND_META, BAND_ORDER, gaugePoint, pullSchema, rupees, scoreFraction, SCORE_MAX, SCORE_MIN, type PullForm } from './logic';
import type { CreditReportView, FactorView, ScoreBand, SimAction } from './types';

/** Shown on every surface that renders simulator output. Never present simulated data as real. */
export function SimulatedBadge({ className = '' }: { className?: string }) {
  return (
    <Badge tone="warning" className={className} data-testid="simulated-badge" title="This data comes from a development simulator, not a real credit bureau">
      <FlaskConical className="size-3.5" aria-hidden />Simulated data
    </Badge>
  );
}

const SEG_BOUNDS = [300, 550, 650, 750, 800, 900];

export function ScoreGauge({ score, band }: { score: number; band: ScoreBand }) {
  const cx = 110, cy = 110, r = 90;
  const f = scoreFraction(score);
  const dot = gaugePoint(f, cx, cy, r);
  return (
    <figure className="mx-auto w-full max-w-[18rem]">
      <svg viewBox="0 0 220 128" role="img" aria-label={`Credit score ${score} out of ${SCORE_MAX}, band ${BAND_META[band].label}`} className="h-auto w-full">
        {BAND_ORDER.map((b, i) => (
          <path key={b} d={arcPath(scoreFraction(SEG_BOUNDS[i]!) + 0.004, scoreFraction(SEG_BOUNDS[i + 1]!) - 0.004, cx, cy, r)} fill="none" stroke={BAND_META[b].color} strokeWidth={b === band ? 18 : 12} strokeLinecap="butt" opacity={b === band ? 1 : 0.3} />
        ))}
        <circle cx={dot.x} cy={dot.y} r={10} fill="#0a1633" stroke="#fff" strokeWidth={3.5} style={{ filter: 'drop-shadow(0 2px 4px rgb(0 0 0 / .35))' }} />
        <text x={cx} y={cy - 18} textAnchor="middle" className="fill-navy dark:fill-white" style={{ fontSize: 42, fontWeight: 800, fontFamily: 'var(--font-display)' }}>{score}</text>
        <text x={cx} y={cy + 4} textAnchor="middle" className="fill-muted" style={{ fontSize: 12 }}>out of {SCORE_MAX}</text>
        <text x={cx - r} y={cy + 20} textAnchor="middle" className="fill-muted" style={{ fontSize: 10 }}>{SCORE_MIN}</text>
        <text x={cx + r} y={cy + 20} textAnchor="middle" className="fill-muted" style={{ fontSize: 10 }}>{SCORE_MAX}</text>
      </svg>
      <figcaption className="mx-auto mt-1 w-fit rounded-full px-4 py-1 text-center text-base font-bold text-navy dark:text-white" style={{ background: `color-mix(in srgb, ${BAND_META[band].color} 18%, transparent)` }}>{BAND_META[band].label}</figcaption>
    </figure>
  );
}

export function BandTable({ current }: { current: ScoreBand }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Score bands table">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Score bands</caption>
        <thead><tr className="border-b border-line text-xs text-muted"><th scope="col" className="py-2 pr-3">Band</th><th scope="col" className="py-2 pr-3">Score range</th><th scope="col" className="py-2">What it means</th></tr></thead>
        <tbody>
          {BAND_ORDER.map((b) => (
            <tr key={b} className={`border-b border-line/60 align-top ${b === current ? 'bg-surface-blue font-semibold' : ''}`}>
              <th scope="row" className="py-2 pr-3 font-semibold"><span aria-hidden className="mr-2 inline-block size-2.5 rounded-full" style={{ background: BAND_META[b].color }} />{BAND_META[b].label}{b === current && <span className="ml-2 text-xs text-brand-deep">(you)</span>}</th>
              <td className="py-2 pr-3 whitespace-nowrap">{BAND_META[b].range}</td>
              <td className="py-2 text-muted">{BAND_META[b].message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const STATUS_TONE = { STRONG: 'success', OK: 'warning', WEAK: 'danger' } as const;
const STATUS_TEXT = { STRONG: 'Strong', OK: 'Fair', WEAK: 'Needs attention' } as const;
export function FactorList({ factors }: { factors: FactorView[] }) {
  return (
    <ul className="space-y-3">
      {factors.map((f) => (
        <li key={f.key} className="rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-navy">{f.label} <span className="font-normal text-muted">({f.weightPct}% of the score, approx.)</span></p>
            <Badge tone={STATUS_TONE[f.status]}>{STATUS_TEXT[f.status]}</Badge>
          </div>
          <div className="mt-2 h-2 rounded-full bg-surface-blue" aria-hidden><div className="h-2 rounded-full bg-brand" style={{ width: `${f.weightPct * 2.5}%` }} /></div>
          <p className="mt-2 text-sm">{f.value}</p>
          <p className="text-xs text-muted">{f.tip}</p>
        </li>
      ))}
    </ul>
  );
}

export function AccountsSummary({ report }: { report: CreditReportView['report'] }) {
  const active = report.accounts.filter((a) => a.status === 'ACTIVE');
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted">Active accounts</dt><dd className="font-bold">{active.length}</dd></div>
        <div><dt className="text-xs text-muted">Card utilisation</dt><dd className="font-bold">{report.utilisation.pct}%</dd></div>
        <div><dt className="text-xs text-muted">Overdue amount</dt><dd className="font-bold">{rupees(report.dues.totalOverdueMinor)}</dd></div>
        <div><dt className="text-xs text-muted">On-time payments</dt><dd className="font-bold">{report.paymentHistory.onTimePct}%</dd></div>
      </dl>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Accounts table">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <caption className="sr-only">Your credit accounts</caption>
          <thead><tr className="border-b border-line text-xs text-muted"><th scope="col" className="py-2 pr-3">Account</th><th scope="col" className="py-2 pr-3">Status</th><th scope="col" className="py-2 pr-3">Opened</th><th scope="col" className="py-2 pr-3 text-right">Balance</th><th scope="col" className="py-2 text-right">Overdue</th></tr></thead>
          <tbody>
            {report.accounts.map((a) => (
              <tr key={a.id} className="border-b border-line/60">
                <th scope="row" className="py-2 pr-3 font-medium">{titleCase(a.type)}<span className="block text-xs font-normal text-muted">{a.lender} {a.accountMasked}</span></th>
                <td className="py-2 pr-3">{a.status === 'ACTIVE' ? 'Active' : 'Closed'}{a.dpd > 0 ? `, ${a.dpd} days late` : ''}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{formatDate(a.openedOn)}</td>
                <td className="py-2 pr-3 text-right">{rupees(a.balanceMinor)}</td>
                <td className="py-2 text-right">{rupees(a.overdueMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">{report.enquiries.length} credit enquir{report.enquiries.length === 1 ? 'y' : 'ies'} in the last 12 months. Oldest account: {Math.floor(report.ageOfCredit.oldestMonths / 12)} years {report.ageOfCredit.oldestMonths % 12} months.</p>
    </div>
  );
}

export function PaymentGrid({ months }: { months: { month: string; status: string }[] }) {
  const mark = (s: string) => (s === 'ON_TIME' ? '✓' : s === 'LATE_30' ? '30' : s === 'LATE_60' ? '60' : '90+');
  return (
    <div>
      <ul className="grid grid-cols-6 gap-1 sm:grid-cols-12" aria-label="Payment history, oldest to newest">
        {months.map((m) => (
          <li key={m.month} className={`rounded p-1 text-center text-[11px] ${m.status === 'ON_TIME' ? 'bg-surface-green text-success' : 'bg-red-50 text-danger'}`}>
            <span className="block text-[9px] text-muted">{m.month.slice(2)}</span>
            <span aria-hidden>{mark(m.status)}</span>
            <span className="sr-only">{m.month}: {m.status === 'ON_TIME' ? 'on time' : `${m.status.replace('LATE_', '')} days late`}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">✓ paid on time. Numbers show days late.</p>
    </div>
  );
}

export function HistoryChart() {
  const q = useQuery({ queryKey: cq.history, queryFn: getHistory });
  if (q.isLoading) return <Skeleton className="h-48 rounded-xl" />;
  if (q.isError) return <ErrorState compact error={q.error} onRetry={() => q.refetch()} />;
  const data = (q.data ?? []).map((p) => ({ date: formatDate(p.at), score: p.score }));
  if (data.length < 2) return <p className="text-sm text-muted">Your score history appears here after your next monthly refresh. So far: {data.length} reading{data.length === 1 ? '' : 's'}{data[0] ? ` (${data[0].score} on ${data[0].date})` : ''}.</p>;
  return (
    <div>
      <div className="h-48 w-full" role="img" aria-label={`Score history line chart, ${data.length} readings from ${data[0]!.score} to ${data[data.length - 1]!.score}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} />
            <YAxis domain={[SCORE_MIN, SCORE_MAX]} tick={{ fontSize: 11 }} />
            <Tooltip />
            <Line type="monotone" dataKey="score" stroke="#1d4ed8" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only"><caption>Score history</caption><thead><tr><th scope="col">Date</th><th scope="col">Score</th></tr></thead><tbody>{data.map((d, i) => <tr key={i}><td>{d.date}</td><td>{d.score}</td></tr>)}</tbody></table>
    </div>
  );
}

export function Simulator({ report }: { report: CreditReportView }) {
  const uid = useId();
  const hasCards = report.report.utilisation.revolvingLimitMinor > 0;
  const cur = report.report.utilisation.pct;
  const [picked, setPicked] = useState<number | null>(null);
  const target = Math.min(picked ?? cur, cur);
  const setTarget = setPicked;
  const [clear, setClear] = useState(false);
  const [enq, setEnq] = useState(0);
  const [closeId, setCloseId] = useState('');
  const actions = useMemo<SimAction[]>(() => {
    const a: SimAction[] = [];
    if (hasCards && target < cur) a.push({ type: 'PAY_DOWN_UTILISATION', targetPct: target });
    if (clear) a.push({ type: 'CLEAR_DUES' });
    if (enq > 0) a.push({ type: 'NEW_ENQUIRY', count: enq });
    if (closeId) a.push({ type: 'CLOSE_ACCOUNT', accountId: closeId });
    return a;
  }, [hasCards, target, cur, clear, enq, closeId]);
  const q = useQuery({ queryKey: ['credit', 'sim', JSON.stringify(actions)], queryFn: () => simulate(actions), enabled: actions.length > 0, staleTime: 60_000, placeholderData: (p) => p });
  const active = report.report.accounts.filter((a) => a.status === 'ACTIVE');
  return (
    <div className="space-y-4">
      <p className="rounded-lg bg-amber-50 p-3 text-xs text-warning" role="note">Estimate only. This what-if uses a simple, published rule model, not your bureau’s algorithm, so real results will differ.</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-4">
          {hasCards && (
            <div>
              <label htmlFor={`${uid}-u`} className="text-sm font-medium">Card utilisation after paying down: <span className="font-bold">{target}%</span></label>
              <input id={`${uid}-u`} type="range" min={0} max={cur} step={1} value={target} onChange={(e) => setTarget(Number(e.target.value))} aria-valuetext={`${target} percent`} className="mt-1 w-full accent-[var(--color-brand)]" disabled={cur === 0} />
              <p className="text-xs text-muted">Today: {cur}%. Slide left to see the effect of paying cards down.</p>
            </div>
          )}
          {report.report.dues.accountsWithDues > 0 && (
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} className="mt-1 size-4" />Clear all overdue amounts ({rupees(report.report.dues.totalOverdueMinor)})</label>
          )}
          <div>
            <label htmlFor={`${uid}-e`} className="text-sm font-medium">New credit applications: <span className="font-bold">{enq}</span></label>
            <input id={`${uid}-e`} type="range" min={0} max={5} step={1} value={enq} onChange={(e) => setEnq(Number(e.target.value))} aria-valuetext={`${enq} applications`} className="mt-1 w-full accent-[var(--color-brand)]" />
          </div>
          <div>
            <label htmlFor={`${uid}-c`} className="text-sm font-medium">Close an account</label>
            <select id={`${uid}-c`} value={closeId} onChange={(e) => setCloseId(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm">
              <option value="">None</option>
              {active.map((a) => <option key={a.id} value={a.id}>{titleCase(a.type)} {a.accountMasked}</option>)}
            </select>
          </div>
        </div>
        <div aria-live="polite" className="rounded-xl bg-surface-blue p-4">
          {actions.length === 0 ? <p className="text-sm text-muted">Change a setting to see an estimated effect.</p>
            : q.isError ? <ErrorState compact error={q.error} onRetry={() => q.refetch()} />
            : !q.data ? <Skeleton className="h-24" />
            : (
              <div>
                <Badge tone="warning">Estimate</Badge>
                <p className="mt-2 text-sm text-muted">Estimated score</p>
                <p className="text-3xl font-extrabold text-navy">{q.data.estimatedScore} <span className={`text-base font-bold ${q.data.delta >= 0 ? 'text-success' : 'text-danger'}`}>({q.data.delta >= 0 ? '+' : ''}{q.data.delta})</span></p>
                <p className="text-xs text-muted">Likely range {q.data.likelyRange.min} to {q.data.likelyRange.max}</p>
                <p className="mt-2 text-sm font-semibold">{q.data.bandChanged ? `Band: ${BAND_META[q.data.currentBand].label} to ${BAND_META[q.data.estimatedBand].label}` : `Stays in ${BAND_META[q.data.currentBand].label}`}</p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">{q.data.steps.map((s, i) => <li key={i}>{s.explanation}</li>)}</ul>
                <p className="mt-2 text-[11px] text-muted">{q.data.disclaimer}</p>
              </div>
            )}
        </div>
      </div>
    </div>
  );
}

export function ImprovementPlan() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cq.plan, queryFn: getPlan });
  const remind = useMutation({
    mutationFn: ({ id, days }: { id: string; days: number }) => scheduleReminder(id, days),
    onSuccess: (_d, v) => { toast.success(`We will remind you in ${v.days} days`); void qc.invalidateQueries({ queryKey: ['account', 'notif'] }); },
  });
  if (q.isLoading) return <Skeleton className="h-32 rounded-xl" />;
  if (q.isError) return <ErrorState compact error={q.error} onRetry={() => q.refetch()} />;
  const actions = q.data?.actions ?? [];
  if (!actions.length) return <p className="text-sm text-muted">Nothing urgent. Keep paying on time and keep utilisation low to hold your score.</p>;
  return (
    <ol className="space-y-3">
      {actions.map((a) => (
        <li key={a.id} className="rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="font-semibold text-navy"><span className="mr-2 inline-grid size-6 place-items-center rounded-full bg-brand text-xs text-white" aria-hidden>{a.priority}</span><span className="sr-only">Step {a.priority}: </span>{a.title}</p>
            <Badge tone="info">{a.expectedImpact.maxPoints > 0 ? `Estimated +${a.expectedImpact.minPoints} to +${a.expectedImpact.maxPoints} points` : 'Protects your score'}</Badge>
          </div>
          <p className="mt-1 text-sm">{a.why}</p>
          <p className="text-sm text-muted">{a.howTo}</p>
          <p className="text-xs text-muted">{a.expectedImpact.timeframe}</p>
          <Button size="sm" variant="outline" className="mt-2" loading={remind.isPending && remind.variables?.id === a.id} onClick={() => remind.mutate({ id: a.id, days: a.suggestedReminderDays })}><Bell className="size-4" aria-hidden />Remind me in {a.suggestedReminderDays} days<span className="sr-only"> about {a.title}</span></Button>
        </li>
      ))}
    </ol>
  );
}

export function Alerts() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cq.alerts, queryFn: getAlerts });
  const read = useMutation({ mutationFn: readAlert, onSuccess: () => { void qc.invalidateQueries({ queryKey: cq.alerts }); } });
  if (q.isLoading) return <Skeleton className="h-16 rounded-xl" />;
  if (q.isError) return <ErrorState compact error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <p className="text-sm text-muted">No alerts. We check your report every month and tell you about a score drop, a new enquiry or a new account.</p>;
  return (
    <ul className="space-y-2">
      {q.data.map((a) => {
        const c = ALERT_COPY[a.kind] ?? { title: titleCase(a.kind), body: () => '' };
        return (
          <li key={a.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm ${a.readAt ? 'border-line' : 'border-amber-300 bg-amber-50'}`}>
            <div><p className="font-semibold">{c.title} {!a.readAt && <Badge tone="warning">New</Badge>}</p><p className="text-muted">{c.body(a.payload)}</p><p className="text-xs text-muted">{formatDate(a.createdAt)}</p></div>
            {!a.readAt && <Button size="sm" variant="outline" loading={read.isPending && read.variables === a.id} onClick={() => read.mutate(a.id)}>Mark as read<span className="sr-only">: {c.title}</span></Button>}
          </li>
        );
      })}
    </ul>
  );
}

export function PullFormCard({ onSubmit, pending, defaultName }: { onSubmit: (v: { pan: string; dob: string; name?: string }) => void; pending: boolean; defaultName?: string }) {
  const f = useForm<PullForm>({ resolver: zodResolver(pullSchema), defaultValues: { pan: '', dob: '', name: defaultName ?? '' } });
  const e = f.formState.errors;
  return (
    <form noValidate onSubmit={f.handleSubmit((v) => { const p = pullSchema.parse(v); onSubmit({ pan: p.pan, dob: p.dob, name: p.name }); })} className="space-y-4">
      <TextField label="PAN" required autoComplete="off" inputMode="text" maxLength={10} placeholder="ABCDE1234F" error={e.pan?.message} hint="Used only to find your report. Stored encrypted; shown masked." {...f.register('pan')} />
      <TextField label="Date of birth" required type="date" autoComplete="bday" error={e.dob?.message} {...f.register('dob')} />
      <TextField label="Full name as on PAN" required autoComplete="name" error={e.name?.message} {...f.register('name')} />
      <Button type="submit" loading={pending}>Get my free credit report</Button>
    </form>
  );
}
