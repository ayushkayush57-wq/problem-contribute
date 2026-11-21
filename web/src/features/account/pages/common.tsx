import type { ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import { Skeleton } from '@/components/ui/primitives';

export function Page({
  title,
  description,
  children,
  actions,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section>
      <Helmet>
        <title>{`${title} · My Fincaploan`}</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            {title}
          </h1>
          {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
export const ListSkeleton = ({ rows = 3 }: { rows?: number }) => (
  <div className="space-y-3" role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => (
      <Skeleton key={i} className="h-20 rounded-2xl" />
    ))}
  </div>
);
