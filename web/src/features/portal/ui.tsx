import { useEffect, useState, type ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import { Copy, Check } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/feedback/feedback';
import { Skeleton } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';

export function PortalHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <Helmet>
        <title>{`${title} · Fincaploan Partner Portal`}</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-navy sm:text-3xl">
          {title}
        </h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

/** Loading skeleton / error with retry / content. */
export function QueryView({
  q,
  children,
  rows = 3,
}: {
  q: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
    data: unknown;
  };
  children: ReactNode;
  rows?: number;
}) {
  if (q.isPending)
    return (
      <div className="space-y-3" role="status" aria-label="Loading">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-2xl" />
        ))}
      </div>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />;
  return <>{children}</>;
}

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts up to an integer value; jumps straight to it when the user prefers reduced motion. */
export function CountUp({ value }: { value: number }) {
  const reduced = prefersReducedMotion();
  const [n, setN] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) return;
    let raf = 0;
    const start = performance.now();
    const dur = 600;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / dur);
      setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  return <span>{new Intl.NumberFormat('en-IN').format(reduced ? value : n)}</span>;
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          toast.success('Copied');
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast.error('Could not copy. Select the text and copy manually.');
        }
      }}
    >
      {done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {done ? 'Copied' : label}
    </Button>
  );
}

export const shortId = (id: string) => id.slice(0, 8);
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
