import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Skeleton, Card } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

export const Container = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn('mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8', className)}>{children}</div>
);

export function Breadcrumbs({ items }: { items: { name: string; to?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted">
      <ol className="flex flex-wrap items-center gap-1">
        {items.map((b, i) => (
          <li key={`${b.name}-${i}`} className="flex items-center gap-1">
            {b.to && i < items.length - 1 ? (
              <Link to={b.to} className="u-link hover:text-brand">
                {b.name}
              </Link>
            ) : (
              <span
                aria-current={i === items.length - 1 ? 'page' : undefined}
                className={i === items.length - 1 ? 'text-navy' : ''}
              >
                {b.name}
              </span>
            )}
            {i < items.length - 1 && <ChevronRight className="size-3.5" aria-hidden />}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export const SectionHead = ({
  title,
  sub,
  action,
}: {
  title: string;
  sub?: string;
  action?: ReactNode;
}) => (
  <div className="mb-8 flex flex-wrap items-end justify-between gap-3">
    <div>
      <h2 className="text-2xl font-extrabold sm:text-3xl">{title}</h2>
      {sub && <p className="mt-2 max-w-2xl text-muted">{sub}</p>}
    </div>
    {action}
  </div>
);

export const CardSkeletons = ({ n = 6 }: { n?: number }) => (
  <div
    className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
    aria-busy="true"
    aria-label="Loading products"
  >
    {Array.from({ length: n }, (_, i) => (
      <Card key={i} className="card-premium space-y-3 p-6">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-6 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-9 w-32" />
      </Card>
    ))}
  </div>
);

export function Disclosure({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-2xl border border-line bg-surface-alt p-4 text-xs leading-relaxed text-muted">
      {children}
    </p>
  );
}
export const INDICATIVE_NOTICE =
  "Rates, charges and terms are supplied by the provider and are indicative. Final terms are subject to the provider's approval.";
