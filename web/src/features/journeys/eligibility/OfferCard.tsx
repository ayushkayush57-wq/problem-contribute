import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronDown, CircleHelp, MinusCircle, XCircle } from 'lucide-react';
import { Badge, Card } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { formatDate, formatPaise } from '@/lib/formatting';
import { affordabilityView, amountText, aprText, rateText, REASON_LABEL, tenureText, VERDICT_LABEL } from './present';
import type { CheckStatus, Offer } from './types';

const ICON: Record<CheckStatus, typeof CheckCircle2> = { pass: CheckCircle2, fail: XCircle, unknown: CircleHelp, near: MinusCircle };
const ICON_CLS: Record<CheckStatus, string> = { pass: 'text-success', fail: 'text-danger', unknown: 'text-warning', near: 'text-warning' };

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div><dt className="text-xs text-muted">{label}</dt><dd className="font-display text-lg font-bold text-navy dark:text-white">{value}</dd>{hint && <dd className="text-xs text-muted">{hint}</dd>}</div>;
}

export function AffordabilityBar({ offer }: { offer: Offer }) {
  const v = affordabilityView(offer);
  const id = useId();
  if (v.pct === null) return <p className="text-xs text-muted">{v.text}</p>;
  const width = Math.min(100, v.pct);
  const tone = v.level === 'COMFORTABLE' ? 'bg-success' : v.level === 'WATCH' ? 'bg-warning' : 'bg-danger';
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs"><span id={id} className="font-medium text-navy">Affordability</span><span className="font-semibold">{v.pct}% of income</span></div>
      <div role="meter" aria-labelledby={id} aria-valuemin={0} aria-valuemax={100} aria-valuenow={width} aria-valuetext={v.text} className="relative mt-1 h-2.5 overflow-hidden rounded-full bg-surface-blue">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
        <span aria-hidden className="absolute inset-y-0 left-[40%] w-px bg-navy/40" /><span aria-hidden className="absolute inset-y-0 left-[50%] w-px bg-navy/60" />
      </div>
      <p className="mt-1 text-xs text-muted">{v.text}</p>
      {offer.affordability?.warning && <p role="note" className="mt-2 flex gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-warning"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{offer.affordability.warning}</span></p>}
    </div>
  );
}

export function OfferCard({ offer, resultId, token, compared, canCompare, onToggleCompare }: { offer: Offer; resultId: string; token: string | null; compared: boolean; canCompare: boolean; onToggleCompare: () => void }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const amount = amountText(offer); const rate = rateText(offer);
  const eligible = offer.verdict === 'ELIGIBLE';
  const q = token ? `?t=${encodeURIComponent(token)}` : '';
  return (
    <Card className={`relative overflow-hidden p-5 transition duration-200 hover:-translate-y-0.5 hover:shadow-pop sm:p-6 ${offer.placement === 'SPONSORED_SLOT' ? 'border-brand/50' : ''} ${offer.rank === 1 ? 'border-accent-deep/60 ring-1 ring-accent/30' : ''}`}>
      {offer.rank === 1 && <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-accent to-brand" />}
      <article aria-label={`${offer.productName} by ${offer.lender.name}`}>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {offer.placement === 'SPONSORED_SLOT' && <Badge tone="info">Sponsored</Badge>}
              {offer.rank !== null && <Badge tone="neutral">#{offer.rank}</Badge>}
              <Badge tone={eligible ? 'success' : 'warning'}>{eligible ? <CheckCircle2 className="size-3.5" aria-hidden /> : <CircleHelp className="size-3.5" aria-hidden />}{VERDICT_LABEL[offer.verdict]}</Badge>
            </div>
            <h3 className="mt-2 break-words font-display text-xl font-bold">{offer.productName}</h3>
            <p className="text-sm text-muted">{offer.lender.name}</p>
          </div>
          <div className="min-w-24 text-right text-xs text-muted"><span className="block font-display text-3xl font-extrabold text-navy dark:text-white">{offer.matchScore}<span className="text-sm font-semibold text-muted">/100</span></span>match score<span aria-hidden className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-surface-blue"><span className={`block h-full rounded-full ${offer.matchScore >= 75 ? 'bg-accent-deep' : offer.matchScore >= 50 ? 'bg-brand' : 'bg-warning'}`} style={{ width: `${Math.max(4, Math.min(100, offer.matchScore))}%` }} /></span></div>
        </header>

        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 rounded-2xl bg-surface-alt p-4 sm:grid-cols-3 [&>*]:min-w-0">
          <Stat label={amount.label} value={amount.value} />
          <Stat label="EMI a month" value={formatPaise(offer.emiMinor)} />
          <Stat label={rate.label} value={rate.value} />
          <Stat label="APR including fees" value={aprText(offer)} />
          <Stat label="Tenure" value={tenureText(offer.tenureMonths)} />
          <Stat label="Total interest" value={formatPaise(offer.totalInterestMinor)} />
        </dl>

        <div className="mt-4"><AffordabilityBar offer={offer} /></div>

        <p className="mt-3 text-xs text-muted">Indicative only, not a sanction. The lender decides after its own checks.</p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((o) => !o)}>
            Why this offer<ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={compared} disabled={!compared && !canCompare} onChange={onToggleCompare} />
              Compare<span className="sr-only"> {offer.productName}</span>
            </label>
            <Button asChild className="glow-btn rounded-full"><Link to={`/check-eligibility/continue/${resultId}/${offer.productSlug}${q}`}>Continue<span className="sr-only"> with {offer.productName}</span></Link></Button>
          </div>
        </div>

        <div id={panel} hidden={!open} className="mt-4 space-y-4 border-t border-line pt-4 text-sm">
          <section aria-label="How you match">
            <h4 className="font-semibold">How you match this lender</h4>
            <ul className="mt-2 space-y-1.5">
              {offer.reasons.map((r) => {
                const I = ICON[r.status];
                return <li key={r.code + r.message} className="flex gap-2"><I className={`mt-0.5 size-4 shrink-0 ${ICON_CLS[r.status]}`} aria-hidden /><span><span className="sr-only">{REASON_LABEL[r.status]}: </span>{r.message}</span></li>;
              })}
            </ul>
          </section>
          {offer.assumptions.length > 0 && (
            <section aria-label="Assumptions"><h4 className="font-semibold">Assumptions</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{offer.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></section>
          )}
          {offer.fees && offer.fees.lines.length > 0 && (
            <section aria-label="Fees"><h4 className="font-semibold">Upfront fees (estimated)</h4>
              <ul className="mt-2 space-y-1">{offer.fees.lines.map((l) => <li key={l.label + l.kind} className="flex justify-between gap-3"><span>{l.label}{l.platform ? ' (platform fee, charged by us)' : ''}</span><span className="font-medium">{formatPaise(l.amountMinor)} + GST {formatPaise(l.gstMinor)}</span></li>)}</ul>
            </section>
          )}
          <section aria-label="Match score"><h4 className="font-semibold">How the match score is made</h4>
            <p className="mt-1 text-muted">Fit {offer.components.fit}, rate {offer.components.rate}, total cost {offer.components.cost}, speed {offer.components.speed}, features {offer.components.features} (each out of 100), combined with the published weights. {offer.placement === 'SPONSORED_SLOT' ? 'This lender pays for the sponsored position; that does not change your eligibility result or the score.' : ''}</p>
          </section>
          <p className="text-xs text-muted">Source: {offer.dataSource ?? 'lender listing'}{offer.lastVerifiedAt ? `, last verified ${formatDate(offer.lastVerifiedAt)}` : ''}. {offer.ruleSource.source === 'RULE_VERSION' ? `Eligibility rules v${offer.ruleSource.version}.` : 'Eligibility from the lender listing.'}</p>
        </div>
      </article>
    </Card>
  );
}
