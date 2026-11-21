import { AlertTriangle, ExternalLink, FileText, Phone, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/primitives';
import { formatBps, formatDate, formatPaise } from '@/lib/formatting';
import {
  FEE_KIND_LABEL,
  feeAmountText,
  formatFieldValue,
  fyText,
  slabProfile,
  staleness,
} from './catalogFormat';
import type {
  CategoryField,
  CostIllustration,
  Provider,
  PublicFee,
  PublicInsurerStat,
  PublicProduct,
  PublicRider,
  PublicSlab,
} from '../types';

export const NOT_SUPPLIED = 'Not supplied';
const human = (s: string) =>
  s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());

export function Panel({
  title,
  id,
  children,
  note,
}: {
  title: string;
  id?: string;
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={id ? `${id}-h` : undefined}
      className="scroll-mt-24 rounded-3xl border border-line bg-surface p-6 shadow-card sm:p-8"
    >
      <h2
        id={id ? `${id}-h` : undefined}
        className="mb-5 flex items-center gap-3 text-xl font-extrabold tracking-tight text-navy"
      >
        <span className="h-6 w-1 shrink-0 rounded-full bg-grad-brand" aria-hidden="true" />
        {title}
      </h2>
      {children}
      {note && <p className="mt-3 text-xs text-muted">{note}</p>}
    </section>
  );
}

/** Label/value grid. Pass null/undefined for values the provider has not supplied: they render as "Not supplied", never as zero. */
export function Facts({
  rows,
  hideMissing = false,
}: {
  rows: [string, string | null | undefined][];
  hideMissing?: boolean;
}) {
  const shown = hideMissing ? rows.filter((r) => r[1]) : rows;
  if (!shown.length) return <p className="text-sm text-muted">{NOT_SUPPLIED} by the provider.</p>;
  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {shown.map(([k, v]) => (
        <div key={k} className="min-w-0 rounded-2xl bg-surface-alt px-4 py-3">
          <dt className="text-xs font-medium text-muted">{k}</dt>
          <dd className={v ? 'font-semibold text-navy' : 'text-sm text-muted'}>
            {v || NOT_SUPPLIED}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Warning shown when the data's verification date is older than 90 days (or missing). */
export function StaleWarning({
  lastVerifiedAt,
  compact = false,
}: {
  lastVerifiedAt: string | null;
  compact?: boolean;
}) {
  const s = staleness(lastVerifiedAt);
  if (!s.stale) return null;
  const msg =
    s.ageDays === null
      ? 'This data has no verification date.'
      : `This data was last verified ${s.ageDays} days ago.`;
  if (compact)
    return (
      <Badge tone="warning">
        <AlertTriangle className="size-3" aria-hidden />
        Check with provider
      </Badge>
    );
  return (
    <p
      role="note"
      data-testid="stale-warning"
      className="flex items-start gap-2 rounded-2xl border border-warning/40 bg-amber-50 p-4 text-sm text-warning"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <strong>Data may be out of date.</strong> {msg} Rates and charges may have changed: confirm
        current terms with {`the provider`} before you decide.
      </span>
    </p>
  );
}

/* ---------------- loans ---------------- */

export function FeesTable({ fees }: { fees: PublicFee[] }) {
  if (!fees.length)
    return (
      <p className="text-sm text-muted">
        The provider has not supplied a fee schedule. Ask the lender for the Key Fact Statement
        before you apply.
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-sm [&_thead]:bg-surface-alt [&_thead_th]:px-3 [&_thead_th]:py-2.5 [&_tbody_td]:px-3 [&_tbody_th]:px-3">
        <caption className="sr-only">Fees and charges</caption>
        <thead>
          <tr className="text-xs text-muted">
            <th scope="col" className="py-2 pr-4 font-medium">
              Charge
            </th>
            <th scope="col" className="pr-4 font-medium">
              Amount
            </th>
            <th scope="col" className="pr-4 font-medium">
              GST
            </th>
            <th scope="col" className="font-medium">
              Applies when
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {fees.map((f, i) => (
            <tr key={`${f.kind}-${i}`}>
              <th scope="row" className="py-2.5 pr-4 text-left font-medium text-navy">
                {f.label}
                <span className="block text-xs font-normal text-muted">
                  {FEE_KIND_LABEL[f.kind] ?? human(f.kind)}
                  {f.platformFee ? ' · charged by the platform, not the lender' : ''}
                </span>
              </th>
              <td className="pr-4 font-semibold">{feeAmountText(f)}</td>
              <td className="pr-4">{f.gstApplicable ? 'Extra' : 'Not applicable'}</td>
              <td className="text-muted">{f.appliesWhen || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CostIllustrationCard({
  ill,
  aprBps,
}: {
  ill: CostIllustration;
  aprBps: number | null;
}) {
  return (
    <div
      data-testid="cost-illustration"
      className="rounded-2xl border border-brand/30 bg-surface-blue/60 p-4 sm:p-5"
    >
      <p className="mb-3 flex items-start gap-2 text-sm">
        <Badge tone="info">Indicative</Badge>
        <span className="text-muted">{ill.label}</span>
      </p>
      <p className="text-sm">
        Example: a loan of <strong>{formatPaise(ill.sampleAmountMinor)}</strong> for{' '}
        <strong>{ill.sampleTenureMonths} months</strong>
        {aprBps !== null ? (
          <>
            . Provider-stated APR: <strong>{formatBps(aprBps)}</strong>
          </>
        ) : null}
        .
      </p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {ill.scenarios.map((s) => (
          <div
            key={s.label}
            className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card"
          >
            <h3 className="text-sm font-semibold text-navy">
              {s.label} ({formatBps(s.annualRateBps)})
            </h3>
            <dl className="mt-2 space-y-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Monthly EMI</dt>
                <dd className="font-semibold">{formatPaise(s.emiMinor)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Total interest</dt>
                <dd>{formatPaise(s.totalInterestMinor)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Upfront fees + GST</dt>
                <dd>
                  {ill.feesSupplied
                    ? formatPaise(BigInt(s.upfrontFeesMinor) + BigInt(s.gstOnFeesMinor))
                    : 'No fees supplied'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-line pt-1">
                <dt className="font-medium text-navy">Total you pay (indicative)</dt>
                <dd className="font-bold text-navy">{formatPaise(s.totalPayableMinor)}</dd>
              </div>
              {s.effectiveAprBps !== null && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Effective annual cost incl. fees</dt>
                  <dd>{formatBps(s.effectiveAprBps)}</dd>
                </div>
              )}
            </dl>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">
        {ill.method} GST assumed at {formatBps(ill.gstAssumptionBps)} on fees.
        {ill.notIncluded.contingentCharges.length > 0 && (
          <> Not included: {ill.notIncluded.contingentCharges.join(', ')}.</>
        )}
        {ill.notIncluded.unquantifiedFees.length > 0 && (
          <>
            {' '}
            Fees without an amount are not included: {ill.notIncluded.unquantifiedFees.join(', ')}.
          </>
        )}
      </p>
    </div>
  );
}

export function RateSlabTable({ slabs }: { slabs: PublicSlab[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-left text-sm [&_thead]:bg-surface-alt [&_thead_th]:px-3 [&_thead_th]:py-2.5 [&_tbody_td]:px-3 [&_tbody_th]:px-3">
        <caption className="sr-only">Indicative interest rates by customer profile</caption>
        <thead>
          <tr className="text-xs text-muted">
            <th scope="col" className="py-2 pr-4 font-medium">
              Customer profile
            </th>
            <th scope="col" className="pr-4 font-medium">
              Interest rate p.a.
            </th>
            <th scope="col" className="pr-4 font-medium">
              Processing fee
            </th>
            <th scope="col" className="font-medium">
              Effective from
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {slabs.map((s, i) => (
            <tr key={i}>
              <th scope="row" className="py-2.5 pr-4 text-left font-medium text-navy">
                {slabProfile(s)}
              </th>
              <td className="pr-4 font-semibold">{formatBps(s.rateBps)}</td>
              <td className="pr-4">{s.feeBps !== null ? formatBps(s.feeBps) : NOT_SUPPLIED}</td>
              <td className="text-muted">{formatDate(s.effectiveFrom)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Links to the lender's own disclosure documents. */
export function DisclosureLinks({
  links,
}: {
  links: { label: string; href: string | null | undefined }[];
}) {
  const shown = links.filter((l): l is { label: string; href: string } => !!l.href);
  if (!shown.length)
    return (
      <p className="text-sm text-muted">
        The provider has not supplied a Key Fact Statement or sample agreement link. Ask the lender
        for them before you apply.
      </p>
    );
  return (
    <ul className="flex flex-wrap gap-3">
      {shown.map((l) => (
        <li key={l.label}>
          <a
            href={l.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 min-h-11 rounded-full border border-line px-4 py-2 text-sm font-semibold text-brand transition hover:border-brand hover:bg-surface-blue"
          >
            <FileText className="size-4" aria-hidden />
            {l.label}
            <ExternalLink className="size-3.5" aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- lender / insurer ---------------- */

export function LenderBlock({
  provider,
  kind,
}: {
  provider: Provider;
  kind: 'LOAN' | 'INSURANCE' | 'OTHER';
}) {
  const hasAnything =
    provider.rbiLicenceNo ||
    provider.irdaiRegNo ||
    provider.grievanceOfficer ||
    provider.customerCare ||
    provider.rating ||
    provider.websiteUrl ||
    provider.description;
  const licence =
    kind === 'INSURANCE'
      ? ['IRDAI registration', provider.irdaiRegNo]
      : ['RBI licence number', provider.rbiLicenceNo];
  const g = provider.grievanceOfficer;
  const c = provider.customerCare;
  const r = provider.rating;
  return (
    <Panel title={`About ${provider.name}`} id="lender">
      <div className="flex items-start gap-4">
        {provider.logoUrl && (
          <img
            src={provider.logoUrl}
            alt={`${provider.name} logo`}
            className="h-12 w-auto max-w-32 rounded object-contain"
            loading="lazy"
          />
        )}
        <div className="min-w-0">
          {provider.kind && <Badge tone="neutral">{human(provider.kind)}</Badge>}
          {provider.description && <p className="mt-2 text-sm">{provider.description}</p>}
        </div>
      </div>
      {!hasAnything && (
        <p className="text-sm text-muted">
          The provider has not supplied licence, grievance or customer-care details.
        </p>
      )}
      <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 [&>div]:min-w-0 [&>div]:rounded-2xl [&>div]:bg-surface-alt [&>div]:px-4 [&>div]:py-3">
        <div>
          <dt className="text-xs text-muted">{licence[0]}</dt>
          <dd className={licence[1] ? 'font-semibold text-navy' : 'text-sm text-muted'}>
            {licence[1] || NOT_SUPPLIED}
          </dd>
        </div>
        {provider.websiteUrl && (
          <div>
            <dt className="text-xs text-muted">Website</dt>
            <dd>
              <a
                href={provider.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="u-link break-all font-semibold text-brand"
              >
                {provider.websiteUrl.replace(/^https:\/\//, '')}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </dd>
          </div>
        )}
        <div>
          <dt className="text-xs text-muted">Grievance officer</dt>
          <dd className={g ? 'text-sm' : 'text-sm text-muted'}>
            {g ? [g.name, g.email, g.phone].filter(Boolean).join(', ') : NOT_SUPPLIED}
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Phone className="size-3" aria-hidden />
            Customer care
          </dt>
          <dd className={c ? 'text-sm' : 'text-sm text-muted'}>
            {c ? [c.phone, c.email].filter(Boolean).join(', ') : NOT_SUPPLIED}
            {c?.url && (
              <>
                {' '}
                ·{' '}
                <a
                  href={c.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="u-link text-brand"
                >
                  Help centre<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </>
            )}
          </dd>
        </div>
        {r && (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted">Rating</dt>
            <dd className="text-sm">
              <strong>{r.value.toFixed(1)} / 5</strong>
              {r.count ? ` from ${r.count.toLocaleString('en-IN')} ratings` : ''}. Source:{' '}
              {r.source ?? 'not stated'}
              {r.asOf ? `, as of ${formatDate(r.asOf)}` : ''}.
            </dd>
          </div>
        )}
      </dl>
    </Panel>
  );
}

/* ---------------- category-specific details (labels come from the same metadata the admin form uses) ---------------- */

export function CategoryDetailRows({
  details,
  fields,
}: {
  details: Record<string, unknown> | undefined;
  fields: CategoryField[] | undefined;
}) {
  const defs = (fields ?? []).filter((f) => f.target === 'categoryDetails');
  const rows: [string, string | null][] = defs.map((d) => [
    d.label,
    formatFieldValue(d, details?.[d.key]),
  ]);
  if (!defs.length) return null;
  return <Facts rows={rows} />;
}

/* ---------------- insurance ---------------- */

export function CsrBlock({ product }: { product: PublicProduct }) {
  const i = product.insurance;
  const stats = product.insurerStats ?? [];
  const planCsr = i?.claimSettlementRatioBps != null ? i : null;
  if (!planCsr && stats.length === 0)
    return (
      <p className="text-sm text-muted">
        No claim settlement ratio has been supplied for this plan or insurer. Check the insurer's
        public disclosure before you decide.
      </p>
    );
  return (
    <div className="space-y-4">
      {planCsr && (
        <p className="text-sm" data-testid="plan-csr">
          <strong className="text-lg text-navy">
            {formatBps(planCsr.claimSettlementRatioBps)}
          </strong>{' '}
          claim settlement ratio for this plan
          {planCsr.csrYear ? <>, {fyText(planCsr.csrYear)}</> : null}
          {planCsr.csrSource ? <>. Source: {planCsr.csrSource}</> : <>. Source not stated</>}.
        </p>
      )}
      {stats.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm [&_thead]:bg-surface-alt [&_thead_th]:px-3 [&_thead_th]:py-2.5 [&_tbody_td]:px-3 [&_tbody_th]:px-3">
            <caption className="mb-1 text-left text-xs text-muted">
              Insurer-level figures, each with its year and source
            </caption>
            <thead>
              <tr className="text-xs text-muted">
                <th scope="col" className="py-2 pr-4 font-medium">
                  Year
                </th>
                <th scope="col" className="pr-4 font-medium">
                  Claim settlement ratio
                </th>
                <th scope="col" className="pr-4 font-medium">
                  Incurred claim ratio
                </th>
                <th scope="col" className="pr-4 font-medium">
                  Solvency ratio
                </th>
                <th scope="col" className="font-medium">
                  Source
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {stats.map((s: PublicInsurerStat, k) => (
                <tr key={k}>
                  <th scope="row" className="py-2 pr-4 text-left font-medium">
                    {fyText(s.year)}
                  </th>
                  <td className="pr-4 font-semibold">
                    {s.csrIndividualBps !== null
                      ? `${formatBps(s.csrIndividualBps)}${s.csrGroupBps !== null ? ` (group ${formatBps(s.csrGroupBps)})` : ''}`
                      : NOT_SUPPLIED}
                  </td>
                  <td className="pr-4">{s.icrBps !== null ? formatBps(s.icrBps) : NOT_SUPPLIED}</td>
                  <td className="pr-4">
                    {s.solvencyRatioBps !== null ? formatBps(s.solvencyRatioBps) : NOT_SUPPLIED}
                  </td>
                  <td>
                    {s.sourceUrl ? (
                      <a
                        href={s.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="u-link text-brand"
                      >
                        {s.source}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    ) : (
                      s.source
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details className="text-xs text-muted">
        <summary className="cursor-pointer font-semibold text-navy">
          What does claim settlement ratio mean?
        </summary>
        <p className="mt-1">
          The share of claims an insurer settled out of those it received in a year. It does not
          show how fast claims were paid, how many were rejected for disputed reasons, or how a plan
          treats your specific case. Compare it with the incurred claim ratio and read the policy
          wording; do not choose on this number alone.
        </p>
      </details>
    </div>
  );
}

export function RidersTable({ riders }: { riders: PublicRider[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-left text-sm [&_thead]:bg-surface-alt [&_thead_th]:px-3 [&_thead_th]:py-2.5 [&_tbody_td]:px-3 [&_tbody_th]:px-3">
        <caption className="sr-only">Riders</caption>
        <thead>
          <tr className="text-xs text-muted">
            <th scope="col" className="py-2 pr-4 font-medium">
              Rider
            </th>
            <th scope="col" className="pr-4 font-medium">
              Type
            </th>
            <th scope="col" className="font-medium">
              Premium
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {riders.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="py-2.5 pr-4 text-left font-medium text-navy">
                {r.label}
                {r.description && (
                  <span className="block text-xs font-normal text-muted">{r.description}</span>
                )}
              </th>
              <td className="pr-4">{r.optional ? 'Optional' : 'Included'}</td>
              <td className="text-muted">{r.premiumNote || 'Ask the insurer'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const TrustNote = () => (
  <p className="flex items-center gap-1.5 text-xs text-muted">
    <ShieldCheck className="size-3.5" aria-hidden />
    Figures are supplied by the provider and shown with their source and verification date.
  </p>
);
