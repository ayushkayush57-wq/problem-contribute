import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Bell, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ErrorState } from '@/components/feedback/feedback';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { categoriesOf, categoryPath, useCategories } from '@/features/public/categories';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatBps, formatDate } from '@/lib/formatting';
import { createAlert, deleteAlert, dk, getCategoryRates, getMyAlerts, markAlertsRead, type SeriesPoint } from '../api';
import { breadcrumbLd } from '../ld';
import { Notice, UpdatedOn, rateRange } from '../parts';

export function RatesIndex() {
  const { categories } = useCategories();
  const loans = categoriesOf(categories, 'LOAN');
  return (
    <Container className="py-10">
      <Seo title="Interest rate tracker" description="Advertised loan interest-rate ranges by lender with the date each was updated, a history chart and rate-drop alerts." canonical="/rates" jsonLd={[breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Rate tracker', path: '/rates' }])]} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Rate tracker' }]} />
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">Interest rate tracker</h1>
      <p className="mt-2 max-w-2xl text-muted">Advertised ranges supplied by lenders, each with an “updated on” date, plus how they have moved. Pick a loan type.</p>
      {loans.length === 0 ? <div className="mt-8"><EmptyState title="No loan categories yet" /></div> : (
        <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{loans.map((c) => (
          <li key={c.key}><Link to={`/rates/${c.key}`} className="hover-lift block h-full rounded-2xl border border-line bg-surface p-5"><c.icon className="size-6 text-brand" aria-hidden /><h2 className="mt-2 text-lg font-bold text-navy">{c.label} rates</h2><p className="mt-1 text-sm text-muted">{c.blurb}</p></Link></li>))}</ul>)}
    </Container>
  );
}

export function RateChart({ series, name }: { series: SeriesPoint[]; name: string }) {
  if (series.length < 2) return <p className="text-sm text-muted">The history chart appears once we have recorded at least two days of data.</p>;
  const data = series.map((p) => ({ date: p.date, low: p.minBps === null ? null : p.minBps / 100, high: p.maxBps === null ? null : p.maxBps / 100 }));
  const label = `${name} advertised rate range over time. From ${formatBps(series[0]!.minBps)} to ${formatBps(series[series.length - 1]!.minBps)} at the low end.`;
  return (
    <figure>
      <div className="h-64" role="img" aria-label={label}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ left: 0, right: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e4eaf2" /><XAxis dataKey="date" tick={{ fontSize: 11 }} /><YAxis tickFormatter={(v) => `${v}%`} width={48} tick={{ fontSize: 11 }} domain={['auto', 'auto']} />
            <Tooltip formatter={(v) => `${Number(v).toFixed(2)}%`} /><Legend />
            <Line type="stepAfter" dataKey="low" name="Lowest advertised" stroke="#0866d9" dot={false} strokeWidth={2} isAnimationActive={false} />
            <Line type="stepAfter" dataKey="high" name="Highest advertised" stroke="#b54708" dot={false} strokeWidth={2} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">{label}</figcaption>
      <details className="mt-2 text-sm"><summary className="cursor-pointer text-brand">View the data as a table</summary>
        <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-line"><table className="w-full text-left text-xs"><caption className="sr-only">Rate history</caption><thead className="bg-surface-blue"><tr><th scope="col" className="p-2">Date</th><th scope="col" className="p-2">Lowest</th><th scope="col" className="p-2">Highest</th></tr></thead>
          <tbody>{series.map((p) => <tr key={p.date} className="border-t border-line"><th scope="row" className="p-2 font-medium">{p.date}</th><td className="p-2">{formatBps(p.minBps)}</td><td className="p-2">{formatBps(p.maxBps)}</td></tr>)}</tbody></table></div></details>
    </figure>
  );
}

const THRESHOLDS = [10, 25, 50, 100];

function Alerts({ categoryKey, categoryName }: { categoryKey: string; categoryName: string }) {
  const { principal } = useAuth();
  const customer = principal?.type === 'CUSTOMER';
  const qc = useQueryClient();
  const [bps, setBps] = useState(25);
  const mine = useQuery({ queryKey: dk.alerts, queryFn: getMyAlerts, enabled: customer });
  const add = useMutation({ mutationFn: () => createAlert({ categoryKey, thresholdBps: bps }), onSuccess: () => { toast.success('Alert created'); void qc.invalidateQueries({ queryKey: dk.alerts }); } });
  const rm = useMutation({ mutationFn: (id: string) => deleteAlert(id), onSuccess: () => void qc.invalidateQueries({ queryKey: dk.alerts }) });
  const read = useMutation({ mutationFn: markAlertsRead, onSuccess: () => void qc.invalidateQueries({ queryKey: dk.alerts }) });
  return (
    <Card className="mt-8 p-5" aria-labelledby="alerts-h">
      <h2 id="alerts-h" className="flex items-center gap-2 text-lg font-bold"><Bell className="size-5 text-brand" aria-hidden />Rate-drop alert</h2>
      {!customer ? <p className="mt-2 text-sm text-muted">Log in to be told in your account when the lowest advertised {categoryName.toLowerCase()} rate falls. <Link className="font-semibold text-brand underline" to="/login">Log in</Link></p> : (
        <>
          <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
            <label className="text-sm font-medium text-navy">Notify me when the lowest rate falls by
              <select value={bps} onChange={(e) => setBps(Number(e.target.value))} className="mt-1 block h-11 rounded-xl border border-line bg-surface px-3 text-sm">{THRESHOLDS.map((t) => <option key={t} value={t}>{formatBps(t)} points</option>)}</select></label>
            <Button type="submit" loading={add.isPending}>Create alert</Button>
          </form>
          {mine.isLoading ? <Skeleton className="mt-4 h-12" /> : mine.isError ? <div className="mt-4"><ErrorState compact error={mine.error} /></div> : (
            <>
              {mine.data && mine.data.alerts.length > 0 && (
                <ul className="mt-4 divide-y divide-line rounded-xl border border-line text-sm" aria-label="Your alerts">{mine.data.alerts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 p-3"><span>{a.product?.name ?? a.category?.name ?? 'Alert'}: drop of {(a.thresholdBps / 100).toFixed(2).replace(/\.?0+$/, "")} points{a.lastNotifiedAt && <span className="block text-xs text-muted">Last notified {formatDate(a.lastNotifiedAt)}</span>}</span>
                    <Button variant="ghost" size="sm" aria-label={`Delete alert for ${a.product?.name ?? a.category?.name ?? 'this item'}`} onClick={() => rm.mutate(a.id)}><Trash2 className="size-4" aria-hidden /></Button></li>))}</ul>)}
              {mine.data && mine.data.notifications.length > 0 && (
                <div className="mt-4"><div className="flex items-center justify-between"><h3 className="text-sm font-bold">Recent alerts</h3>{mine.data.notifications.some((n) => !n.readAt) && <Button variant="ghost" size="sm" onClick={() => read.mutate()}>Mark all read</Button>}</div>
                  <ul className="mt-2 space-y-2">{mine.data.notifications.map((n) => <li key={n.id} className={`rounded-lg border border-line p-3 text-sm ${n.readAt ? '' : 'bg-surface-blue'}`}><p className="font-semibold">{n.link ? <Link className="u-link text-brand" to={n.link}>{n.title}</Link> : n.title}</p>{n.body && <p className="text-muted">{n.body}</p>}<p className="text-xs text-muted">{formatDate(n.createdAt, true)}</p></li>)}</ul></div>)}
            </>)}
        </>)}
    </Card>
  );
}

export function CategoryRatesPage() {
  const { categoryKey = '' } = useParams();
  const q = useQuery({ queryKey: dk.rates(categoryKey), queryFn: () => getCategoryRates(categoryKey), retry: false });
  if (q.isLoading) return <Container className="py-10"><Skeleton className="mb-4 h-9 w-1/2" /><Skeleton className="h-56" /></Container>;
  if (q.error instanceof ApiError && q.error.status === 404) return <Container className="py-16"><Seo title="Rates not found" robots="noindex, nofollow" /><EmptyState title="No rate data for that category" action={<Link to="/rates" className="text-brand underline">Rate tracker</Link>} /></Container>;
  if (q.isError || !q.data) return <Container className="py-16"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Container>;
  const d = q.data;
  const path = `/rates/${d.category.key}`;
  return (
    <Container className="py-10">
      <Seo title={`${d.category.name} interest rates by lender`} description={`Advertised ${d.category.name.toLowerCase()} interest-rate ranges for ${d.lenders.length} lender${d.lenders.length === 1 ? '' : 's'}, with updated-on dates and rate history.`} canonical={path}
        jsonLd={[breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Rate tracker', path: '/rates' }, { name: d.category.name, path }])]} />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Rate tracker', to: '/rates' }, { name: d.category.name }]} />
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">{d.category.name} interest rates</h1>
      <UpdatedOn date={d.updatedOn} />
      <section className="mt-6" aria-labelledby="by-lender"><h2 id="by-lender" className="mb-3 text-xl font-bold">By lender</h2>
        {d.lenders.length === 0 ? <EmptyState title="No lenders list rates for this category yet" /> : (
          <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full min-w-[34rem] text-left text-sm"><caption className="sr-only">Advertised rate range by lender, sorted by lowest advertised rate</caption>
            <thead className="bg-surface-blue text-xs text-muted"><tr><th scope="col" className="p-3">Lender</th><th scope="col" className="p-3">Advertised range</th><th scope="col" className="p-3">Products</th><th scope="col" className="p-3">Updated on</th></tr></thead>
            <tbody>{d.lenders.map((r) => <tr key={r.lender.name} className="border-t border-line"><th scope="row" className="p-3 font-semibold">{r.lender.slug ? <Link className="u-link text-brand" to={`/lenders/${r.lender.slug}`}>{r.lender.name}</Link> : r.lender.name}</th><td className="p-3">{rateRange(r.minRateBps, r.maxRateBps)}</td><td className="p-3">{r.productCount}</td><td className="p-3">{formatDate(r.updatedOn)}</td></tr>)}</tbody></table></div>)}
      </section>
      <section className="mt-8" aria-labelledby="hist-h"><h2 id="hist-h" className="mb-3 text-xl font-bold">History</h2><RateChart series={d.history} name={d.category.name} /></section>
      <Alerts categoryKey={d.category.key} categoryName={d.category.name} />
      <p className="mt-6 text-sm"><Link className="u-link text-brand" to={categoryPath({ key: d.category.key, vertical: 'LOAN' })}>Browse {d.category.name.toLowerCase()} products</Link> · <Link className="u-link text-brand" to="/calculators/emi">EMI calculator</Link></p>
      <div className="mt-6"><Notice>{d.notice}</Notice></div>
    </Container>
  );
}
