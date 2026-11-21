import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { useAuth } from '@/lib/auth/AuthProvider';
import { page } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { shortId } from './lib';
import type { StaffUser } from './types';

/** Staff UUIDs: no name lookup exists (gap G3), so show a short id with copy. */
export function ShortId({ id }: { id: string | null | undefined }) {
  const [done, setDone] = useState(false);
  if (!id) return <span className="text-muted">—</span>;
  return (
    <button
      type="button"
      title={id}
      aria-label={`Copy id ${id}`}
      onClick={() => {
        void navigator.clipboard?.writeText(id).then(() => {
          setDone(true);
          toast.success('Id copied');
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 rounded bg-surface-blue px-1.5 py-0.5 font-mono text-xs text-ink ring-1 ring-inset ring-line transition-colors hover:bg-surface-green focus-visible:outline-2 focus-visible:outline-brand"
    >
      {shortId(id)}
      {done ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
    </button>
  );
}

export const Section = ({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) => (
  <Card className="min-w-0 p-5 sm:p-6">
    <div className="mb-4 flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-display text-base font-bold text-ink">
        <span aria-hidden className="h-4 w-1 rounded-full bg-grad-brand" />
        {title}
      </h2>
      {actions}
    </div>
    {children}
  </Card>
);

export function QueryBoundary<T>({
  q,
  children,
  rows = 3,
}: {
  q: { data: T | undefined; isLoading: boolean; error: unknown; refetch: () => unknown };
  children: (d: T) => ReactNode;
  rows?: number;
}) {
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.isLoading || q.data === undefined)
    return (
      <div className="space-y-3" aria-busy>
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  return <>{children(q.data)}</>;
}

/** Counter animates with rAF unless the user prefers reduced motion. */
export function AnimatedNumber({
  value,
  format = (n: number) => n.toLocaleString('en-IN'),
}: {
  value: number;
  format?: (n: number) => string;
}) {
  const [shown, setShown] = useState(0);
  const reduced =
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const from = useRef(0);
  useEffect(() => {
    if (reduced) return;
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 600);
      setShown(start + (value - start) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  return <span>{format(Math.round(reduced ? value : shown))}</span>;
}

/** Staff picker: uses GET /admin/users when allowed, otherwise falls back to pasting a staff id (gap G3). */
export function StaffPicker({
  value,
  onChange,
  label = 'Staff member',
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const { can } = useAuth();
  const allowed = can('users:view');
  const users = useQuery({
    queryKey: ['crm', 'staff-picker'],
    queryFn: () => page<StaffUser>('/admin/users', { pageSize: 100 }),
    enabled: allowed,
    staleTime: 60_000,
  });
  const cls = 'h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm';
  return (
    <label className="block text-sm font-medium text-ink">
      {label}
      {allowed && users.isLoading ? (
        <select className={cn(cls, 'mt-1.5 font-normal')} disabled aria-busy>
          <option>Loading staff…</option>
        </select>
      ) : allowed && users.data ? (
        <select
          className={cn(cls, 'mt-1.5 font-normal')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Select…</option>
          {users.data.items
            .filter((u) => u.status === 'ACTIVE')
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} ({u.email})
              </option>
            ))}
        </select>
      ) : (
        <>
          <input
            className={cn(cls, 'mt-1.5 font-mono font-normal')}
            value={value}
            onChange={(e) => onChange(e.target.value.trim())}
            placeholder="Staff user UUID"
          />
          <span className="text-xs font-normal text-muted">
            No staff directory available for your role; paste the staff user id.
          </span>
        </>
      )}
    </label>
  );
}

export const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export const FilterRow = ({ children }: { children: ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-card sm:p-4 [&_label]:min-w-0 [&_input]:mt-1 [&_select]:mt-1">
    {children}
  </div>
);

export function Pre({ value }: { value: unknown }) {
  return (
    <pre className="max-h-72 overflow-auto rounded-xl border border-line bg-surface-alt p-3 font-mono text-xs text-ink">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
