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
  return p.attributes.filter((a) => a.value !== null).slice(0, 4).map((a) => ({ label: a.key.replace(/_/g, ' '), value: `${String(a.value)}${a.unit ? ` ${a.unit}` : ''}` }));
}

export function ProductCard({ product: p }: { product: PublicProduct }) {
  const facts = productFacts(p).slice(0, 6);
  return (
    <Card className="hover-lift flex h-full flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Badge tone={p.category.vertical === 'INSURANCE' ? 'info' : 'neutral'}>{p.category.name}</Badge>
          <h3 className="mt-2 text-lg font-bold leading-snug"><Link to={`/products/${p.slug}`} className="u-link hover:text-brand">{p.name}</Link></h3>
          <p className="text-sm text-muted">by {p.provider.name}</p>
        </div>
        <SaveButton slug={p.slug} />
      </div>
      {p.summary && <p className="mt-3 line-clamp-3 text-sm">{p.summary}</p>}
      {facts.length > 0 ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-xl bg-surface-blue/70 p-3 text-sm">
          {facts.map((f) => <div key={f.label}><dt className="text-xs text-muted">{f.label}</dt><dd className="font-semibold text-navy">{f.value}</dd></div>)}
        </dl>
      ) : <p className="mt-4 rounded-xl bg-surface-blue/70 p-3 text-xs text-muted">Product figures have not been supplied. See the detail page.</p>}
      <div className="mt-auto pt-4">
        {p.lastVerifiedAt && <p className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted"><span className="flex items-center gap-1"><BadgeCheck className="size-3.5" aria-hidden />Last verified {formatDate(p.lastVerifiedAt)}</span><StaleWarning lastVerifiedAt={p.lastVerifiedAt} compact /></p>}
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/products/${p.slug}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-semibold text-white transition hover:brightness-110">View details<ArrowRight className="size-3.5" aria-hidden /></Link>
          <CompareButton product={p} />
        </div>
      </div>
    </Card>
  );
}
