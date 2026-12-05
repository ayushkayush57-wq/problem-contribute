import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  CircleDot,
  Percent,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserRound,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { Badge, Card } from '@/components/ui/primitives';
import { formatDate } from '@/lib/formatting';
import { CompareButton } from './CompareButton';
import { SaveButton } from './SaveButton';
import { insuranceFacts, loanFacts, type Fact } from './productFormat';
import { StaleWarning } from './ProductSections';
import { CategoryArt, ProviderLogo } from './ProviderLogo';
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

/** Shorten verbose fact labels for the compact row layout. */
function shortLabel(label: string): string {
  if (label.startsWith('Interest rate')) return 'Interest rate';
  return label;
}

/** Labels promoted to the big headline row (in this order), the rest drop to the sub row. */
const HEADLINE_PRIORITY = [
  'Interest rate p.a.',
  'Loan amount',
  'Tenure',
  'Cover',
  'Policy term',
  'Entry age',
];

/** Split facts into up to 3 headline stats and up to 3 secondary stats for the row card. */
function splitFacts(facts: Fact[]): { headline: Fact[]; rest: Fact[] } {
  const rest = [...facts];
  const headline: Fact[] = [];
  for (const label of HEADLINE_PRIORITY) {
    if (headline.length >= 3) break;
    const i = rest.findIndex((f) => f.label === label);
    if (i >= 0) headline.push(rest.splice(i, 1)[0]!);
  }
  while (headline.length < 3 && rest.length) headline.push(rest.shift()!);
  return { headline, rest: rest.slice(0, 3) };
}

const SUB_ICON: Record<string, ComponentType<{ className?: string }>> = {
  APR: TrendingUp,
  'Processing fee': ReceiptText,
  Age: UserRound,
  'Entry age': UserRound,
};

/**
 * Horizontal row card for list pages: provider identity on the left, headline + secondary stats in
 * the middle, actions on the right. Stacks vertically on small screens.
 */
export function ProductRow({ product: p }: { product: PublicProduct }) {
  const { headline, rest } = splitFacts(productFacts(p));
  return (
    <Card className="card-premium group relative flex flex-col gap-5 p-5 lg:flex-row lg:items-center lg:gap-6 lg:p-6">
      <div className="absolute right-3 top-3 lg:hidden">
        <SaveButton slug={p.slug} />
      </div>
      {/* identity */}
      <div className="flex min-w-0 gap-4 lg:w-[27%] lg:shrink-0">
        <ProviderLogo name={p.provider.name} logoUrl={p.provider.logoUrl} size="lg" decorative />
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold leading-snug text-navy">
            <Link to={`/products/${p.slug}`} className="u-link hover:text-brand">
              {p.name}
            </Link>
          </h3>
          <p className="text-sm text-muted">by {p.provider.name}</p>
          {p.summary && <p className="mt-2 line-clamp-2 text-sm text-muted">{p.summary}</p>}
          <Link
            to={`/products/${p.slug}`}
            className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
          >
            Know more
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>

      {/* stats */}
      <div className="min-w-0 flex-1 lg:border-l lg:border-line lg:pl-6">
        {headline.length > 0 ? (
          <>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
              {headline.map((f) => (
                <div key={f.label} className="min-w-0">
                  <span className="inline-block rounded-md bg-surface-green px-2 py-0.5 text-[10.5px] font-semibold text-success">
                    {shortLabel(f.label)}
                  </span>
                  <p className="mt-1.5 font-display text-[17px] font-extrabold leading-tight text-navy [text-wrap:balance]">
                    {f.value}
                    {f.label.startsWith('Interest rate') && (
                      <span className="ml-1 text-[11px] font-semibold text-muted">p.a.</span>
                    )}
                  </p>
                </div>
              ))}
            </div>
            {rest.length > 0 && (
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3.5 sm:grid-cols-3">
                {rest.map((f) => {
                  const Icon = SUB_ICON[f.label] ?? CircleDot;
                  return (
                    <div key={f.label} className="flex min-w-0 items-start gap-2">
                      <Icon className="mt-0.5 size-4 shrink-0 text-brand/70" aria-hidden />
                      <div className="min-w-0">
                        <dt className="text-[11px] text-muted">{shortLabel(f.label)}</dt>
                        <dd className="font-display text-sm font-bold text-navy">{f.value}</dd>
                      </div>
                    </div>
                  );
                })}
              </dl>
            )}
          </>
        ) : (
          <p className="text-sm text-muted">
            Product figures have not been supplied. See the detail page.
          </p>
        )}
      </div>

      {/* actions */}
      <div className="flex shrink-0 flex-col items-stretch gap-2.5 lg:w-[156px]">
        <Link
          to={`/products/${p.slug}`}
          className="glow-btn inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-brand px-5 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          View Details
          <ArrowRight
            className="size-4 transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </Link>
        <div className="flex items-center justify-center gap-2">
          <CompareButton product={p} className="h-9 px-3 text-xs" />
          <span className="hidden lg:block">
            <SaveButton slug={p.slug} />
          </span>
        </div>
      </div>
    </Card>
  );
}

export function ProductCard({ product: p }: { product: PublicProduct }) {
  const facts = productFacts(p).slice(0, 6);
  const lead = facts[0];
  const LeadIcon =
    p.category.vertical === 'INSURANCE'
      ? ShieldCheck
      : p.category.vertical === 'LOAN'
        ? Percent
        : Sparkles;
  return (
    <Card className="card-premium group relative flex h-full flex-col overflow-hidden p-0">
      <div className="relative">
        <CategoryArt
          categoryKey={p.category.key}
          vertical={p.category.vertical}
          className="aspect-[16/7] w-full"
          imgClassName="absolute bottom-0 right-1 top-0 h-full w-[56%] object-contain object-right p-2.5 sm:p-3"
        />
        <div className="bg-grad-brand absolute inset-x-0 top-0 h-1 opacity-80" aria-hidden="true" />
        <div className="absolute inset-y-0 left-0 flex w-[50%] flex-col justify-between p-4 sm:p-5">
          <ProviderLogo name={p.provider.name} logoUrl={p.provider.logoUrl} decorative />
          <span className="w-fit whitespace-nowrap">
            <Badge tone={p.category.vertical === 'INSURANCE' ? 'info' : 'neutral'}>
              {p.category.name}
            </Badge>
          </span>
        </div>
      </div>
      <div className="flex flex-1 flex-col p-5 pt-4 sm:p-6 sm:pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-bold leading-snug text-navy">
              <Link to={`/products/${p.slug}`} className="u-link hover:text-brand">
                {p.name}
              </Link>
            </h3>
            <p className="text-sm text-muted">by {p.provider.name}</p>
          </div>
          <SaveButton slug={p.slug} />
        </div>
        {p.summary && <p className="mt-3 line-clamp-3 text-sm text-muted">{p.summary}</p>}
        {lead ? (
          <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_1px_2px_rgb(10_22_51/.04)]">
            <div className="flex items-center justify-between gap-3 border-b border-line bg-gradient-to-r from-surface-blue to-surface px-4 py-2.5">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[.05em] text-muted">
                <LeadIcon className="size-3.5 text-brand" aria-hidden />
                {lead.label}
              </span>
              <span className="font-display text-[17px] font-extrabold leading-none text-brand">
                {lead.value}
              </span>
            </div>
            {facts.length > 1 && (
              <dl className="grid grid-cols-2 gap-px bg-line text-sm [&>div:last-child:nth-child(odd)]:col-span-2">
                {facts.slice(1).map((f) => (
                  <div key={f.label} className="bg-surface px-4 py-2.5">
                    <dt className="text-[10.5px] font-medium uppercase tracking-wide text-muted">
                      {f.label}
                    </dt>
                    <dd className="mt-0.5 font-display font-bold text-navy">{f.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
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
      </div>
    </Card>
  );
}
