import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Card } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

/** Mutation + invalidate + success toast. Errors are toasted globally unless `silent`. */
export function useAction<V, R = unknown>(
  fn: (v: V) => Promise<R>,
  opts: {
    invalidate?: QueryKey[];
    success?: string | ((r: R) => string);
    silent?: boolean;
    onSuccess?: (r: R, v: V) => void;
  } = {},
) {
  const qc = useQueryClient();
  return useMutation<R, unknown, V>({
    mutationFn: fn,
    meta: opts.silent ? { silent: true } : undefined,
    onSuccess: async (r, v) => {
      await Promise.all((opts.invalidate ?? []).map((k) => qc.invalidateQueries({ queryKey: k })));
      if (opts.success)
        toast.success(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      opts.onSuccess?.(r, v);
    },
  });
}

export function Section({
  title,
  hint,
  children,
  className,
  actions,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <Card className={cn('min-w-0 p-5 sm:p-6', className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-ink">
            <span aria-hidden className="h-4 w-1 rounded-full bg-grad-brand" />
            {title}
          </h2>
          {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
        </div>
        {actions}
      </div>
      {children}
    </Card>
  );
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed',
        tone === 'warn'
          ? 'border-warning/40 bg-[color-mix(in_srgb,var(--brand-gold)_14%,var(--surface))] text-warning'
          : 'border-line bg-surface-blue/60 text-ink',
      )}
    >
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function ErrorList({ title, items }: { title?: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div
      role="alert"
      className="rounded-xl border border-danger/40 bg-[color-mix(in_srgb,var(--danger)_9%,var(--surface))] p-3 text-sm text-danger"
    >
      {title && <p className="mb-1 font-semibold">{title}</p>}
      <ul className="list-disc space-y-0.5 pl-5">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

export const FormGrid = ({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 }) => (
  <div
    className={cn(
      'grid grid-cols-1 gap-4 [&>*]:min-w-0',
      cols === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2',
    )}
  >
    {children}
  </div>
);

export const shortId = (id: string | null | undefined) => (id ? `${id.slice(0, 8)}…` : '—');
export const toIso = (localDateTime: string): string | undefined =>
  localDateTime ? new Date(localDateTime).toISOString() : undefined;
