import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import { FaqAccordion } from '@/features/public/components/Accordion';
import { formatBps, formatDate, formatPaiseCompact } from '@/lib/formatting';
import type { Editorial, Faq, ProductBrief } from './api';

export const rateRange = (min: number | null | undefined, max: number | null | undefined) =>
  min == null && max == null ? '—' : min != null && max != null && min !== max ? `${formatBps(min)} to ${formatBps(max)}` : formatBps(min ?? max);
const amountRange = (a: string | null, b: string | null) => (a || b ? `${formatPaiseCompact(a)} to ${formatPaiseCompact(b)}` : '—');
const tenureRange = (a: number | null, b: number | null) => (a || b ? `${a ?? '?'} to ${b ?? '?'} months` : '—');

/** Products as a real table (keyboard and screen-reader friendly), each row dated. */
export function ProductTable({ products, caption }: { products: ProductBrief[]; caption: string }) {
  if (products.length === 0) return <p className="text-sm text-muted">No products to show.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-blue text-xs text-muted">
          <tr><th scope="col" className="p-3">Product</th><th scope="col" className="p-3">Interest rate</th><th scope="col" className="p-3">Amount</th><th scope="col" className="p-3">Tenure</th><th scope="col" className="p-3">Processing fee</th><th scope="col" className="p-3">Last verified</th></tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.slug} className="border-t border-line align-top">
              <th scope="row" className="p-3 font-semibold"><Link to={`/products/${p.slug}`} className="u-link text-brand">{p.name}</Link><span className="block text-xs font-normal text-muted">{p.lender.name}</span></th>
              <td className="p-3">{p.loan ? rateRange(p.loan.minRateBps, p.loan.maxRateBps) : p.insurance ? p.insurance.policyType : '—'}</td>
              <td className="p-3">{p.loan ? amountRange(p.loan.minAmountMinor, p.loan.maxAmountMinor) : '—'}</td>
              <td className="p-3">{p.loan ? tenureRange(p.loan.minTenureMonths, p.loan.maxTenureMonths) : '—'}</td>
              <td className="p-3">{p.loan ? rateRange(p.loan.processingFeeBpsMin, p.loan.processingFeeBpsMax) : '—'}</td>
              <td className="p-3">{formatDate(p.lastVerifiedAt)}{p.dataSource && <span className="block text-xs text-muted">{p.dataSource}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UpdatedOn({ date, label = 'Rates last updated' }: { date: string | null; label?: string }) {
  return date ? <p className="text-sm text-muted">{label} on <time dateTime={date}>{formatDate(date)}</time></p> : null;
}

export function Notice({ children }: { children: React.ReactNode }) {
  return <p className="flex gap-2 rounded-2xl border border-line bg-surface-blue p-4 text-xs leading-relaxed text-muted"><Info className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{children}</span></p>;
}

/** Editorial block from the CMS: sanitised HTML from the API, with its sources. */
export function EditorialBlock({ e }: { e: Editorial | null }) {
  if (!e) return null;
  return (
    <section className="mt-8" aria-label={e.title}>
      <h2 className="text-xl font-bold">{e.title}</h2>
      {/* eslint-disable-next-line no-restricted-syntax -- `html` is sanitised server-side (markdown-it with html disabled + sanitize-html) */}
      <div className="rich mt-2" dangerouslySetInnerHTML={{ __html: e.html }} />
      {e.sources.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-muted">{e.sources.map((s) => <li key={s}>{s}</li>)}</ul>}
    </section>
  );
}

export function Faqs({ faqs, title = 'Frequently asked questions' }: { faqs: Faq[]; title?: string }) {
  if (faqs.length === 0) return null;
  return (
    <section className="mt-8" aria-labelledby="faq-h">
      <h2 id="faq-h" className="text-xl font-bold">{title}</h2>
      <div className="mt-3"><FaqAccordion items={faqs.map((f, i) => ({ id: `f${i}`, q: f.q, a: f.a }))} /></div>
    </section>
  );
}

export const CALC_LINKS: Record<string, { to: string; label: string }[]> = {
  default: [{ to: '/calculators/emi', label: 'EMI calculator' }, { to: '/calculators/prepayment', label: 'Part-payment calculator' }, { to: '/calculators/loan-comparison', label: 'Loan comparison' }],
  home_loan: [{ to: '/calculators/home-loan-eligibility', label: 'Home loan eligibility' }, { to: '/calculators/tax-benefit', label: 'Tax benefit' }, { to: '/calculators/emi-vs-rent', label: 'EMI vs rent' }],
  personal_loan: [{ to: '/calculators/emi', label: 'EMI calculator' }, { to: '/calculators/debt-consolidation', label: 'Debt consolidation' }, { to: '/calculators/foreclosure', label: 'Foreclosure cost' }],
  education_loan: [{ to: '/calculators/emi', label: 'EMI calculator' }, { to: '/calculators/tax-benefit', label: 'Tax benefit (80E)' }],
};
export function CalcLinks({ category }: { category?: string }) {
  const links = CALC_LINKS[category ?? ''] ?? CALC_LINKS.default!;
  return (
    <section className="mt-8" aria-labelledby="calc-h">
      <h2 id="calc-h" className="text-xl font-bold">Calculators that may help</h2>
      <ul className="mt-2 flex flex-wrap gap-2">{links.map((l) => <li key={l.to}><Link to={l.to} className="inline-flex rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium text-brand transition hover:border-brand/40 hover:bg-surface-blue hover:shadow-card">{l.label}</Link></li>)}</ul>
    </section>
  );
}
