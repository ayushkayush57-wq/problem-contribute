import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck } from 'lucide-react';
import { Badge, Card } from '@/components/ui/primitives';
import { formatDate } from '@/lib/formatting';
import { CompareButton } from './CompareButton';
import { SaveButton } from './SaveButton';
import { insuranceFacts, loanFacts, type Fact } from './productFormat';
import { StaleWarning } from './ProductSections';
import type { PublicProduct } from '../types';

export function productFacts(p: PublicProduct): Fact[] {
  if (p.loan) return loanFacts(p.loan, p.fees);
  if (p.insurance) return insuranceFacts(p.insurance);
  return p.attributes
    .filter((a) => a.value !== null)
    .slice(0, 4)
    .map((a) => ({
      label: a.key.replace(/_/g, ' '),
      value: `${String(a.value)}${a.unit ? ` ${a.unit}` : ''}`,
    }));
}

function initials(n: string) {
  return n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join();
}

export function ProductCard({ product: p }: { product: PublicProduct }) {
  const facts = productFacts(p).slice(0, 6);
  return (
    <Card className="card-premium group relative flex h-full flex-col overflow-hidden p-5 sm:p-6">
      <div className="bg-grad-brand absolute inset-x-0 top-0 h-1 opacity-80" aria-hidden="true" />
      <div className="flex items-start justify-between gap-3">
        <span
          aria-hidden="true"
          className="bg-grad-brand grid size-12 shrink-0 place-items-center rounded-2xl text-sm font-extrabold text-white shadow-card"
        >
          {initials(p.provider.name)}
        </span>
        <div className="min-w-0 flex-1">
          <Badge tone={p.category.vertical === 'INSURANCE' ? 'info' : 'neutral'}>
            {p.category.name}
          </Badge>
          <h3 className="mt-2 font-display text-lg font-bold leading-snug text-navy">
            <Link to={`/products/${p.slug}`} className="u-link hover:text-brand">
              {p.name}
            </Link>
          </h3>
          <p className="text-sm text-muted">by {p.provider.name}</p>
        </div>
        <SaveButton slug={p.slug} />
      </div>
      {p.summary && <p className="mt-3 line-clamp-3 text-sm text-muted">{p.summary}</p>}
      {facts.length > 0 ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-2xl border border-line bg-surface-alt p-3.5 text-sm">
          {facts.map((f) => (
            <div key={f.label}>
              <dt className="text-xs text-muted">{f.label}</dt>
              <dd className="font-display font-bold text-navy">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-4 rounded-2xl border border-line bg-surface-alt p-3 text-xs text-muted">
          Product figures have not been supplied. See the detail page.
        </p>
      )}
      <div className="mt-auto pt-4">
        {p.lastVerifiedAt && (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="flex items-center gap-1">
              <BadgeCheck className="size-3.5" aria-hidden />
              Last verified {formatDate(p.lastVerifiedAt)}
            </span>
            <StaleWarning lastVerifiedAt={p.lastVerifiedAt} compact />
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/products/${p.slug}`}
            className="glow-btn inline-flex h-11 items-center gap-1.5 rounded-full bg-brand px-5 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            View details
            <ArrowRight
              className="size-4 transition-transform group-hover:translate-x-0.5"
              aria-hidden
            />
          </Link>
          <CompareButton product={p} />
        </div>
      </div>
    </Card>
  );
}
