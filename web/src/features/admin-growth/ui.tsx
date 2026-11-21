import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { AlertTriangle, Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api/client';
import { Card } from '@/components/ui/primitives';
import { formatPaise } from '@/lib/formatting';
import { cn } from '@/lib/utils';
import { shortId } from './api';

/** Mutation that toasts success and invalidates the affected key prefixes. Errors toast globally. */
export function useAction<V, R = unknown>(
  fn: (v: V) => Promise<R>,
  invalidate: QueryKey[],
  success: string | ((r: R) => string),
  onDone?: (r: R) => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silent: true },
    onError: (e: unknown) => {
      toast.error(friendlyError(e));
    },
    onSuccess: (r) => {
      toast.success(typeof success === 'function' ? success(r) : success);
      invalidate.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      onDone?.(r);
    },
  });
}

export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'danger';
  title?: string;
  children: ReactNode;
}) {
  const Icon = tone === 'info' ? Info : AlertTriangle;
  const cls =
    tone === 'info'
      ? 'border-brand/30 bg-surface-blue'
      : tone === 'warning'
        ? 'border-warning/40 bg-[color-mix(in_srgb,var(--brand-gold)_14%,var(--surface))]'
        : 'border-danger/40 bg-[color-mix(in_srgb,var(--danger)_9%,var(--surface))]';
  return (
    <div
      role={tone === 'info' ? 'note' : 'alert'}
      className={cn('flex gap-3 rounded-xl border p-3.5 text-sm', cls)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>
        {title && <p className="font-semibold">{title}</p>}
        <div className="text-ink">{children}</div>
      </div>
    </div>
  );
}
export const Money = ({ v, signed }: { v: string | null | undefined; signed?: boolean }) => {
  const neg = !!v && v.startsWith('-');
  return (
    <span className={cn('tabular-nums', signed && neg && 'text-danger')}>
      {signed && v && !neg && v !== '0' ? '+' : ''}
      {formatPaise(v, { decimals: true })}
    </span>
  );
};
export const IdLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="font-medium text-brand hover:underline">
    {children}
  </Link>
);
export const ShortId = ({ id }: { id: string | null | undefined }) => (
  <code className="text-xs text-muted" title={id ?? undefined}>
    {id ? shortId(id) : '—'}
  </code>
);

export function Tile({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Card className="relative min-w-0 overflow-hidden p-4 sm:p-5">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-grad-brand" />
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1.5 font-display text-2xl font-extrabold tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );
}
export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-card sm:p-4">
      {children}
    </div>
  );
}

/** Friendly rewriting of known server business errors. */
export function friendlyError(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong.';
  const m = e.message;
  if (/reviewer cannot also approve/i.test(m))
    return 'Separation of duties: the person who started the review cannot also approve. Ask another approver.';
  if (/submitter cannot approve/i.test(m))
    return 'Separation of duties: the submitter cannot approve their own campaign.';
  if (/Verification incomplete/i.test(m))
    return `${m}. Mark the listed verifications as VERIFIED first.`;
  if (/cannot decide your own/i.test(m))
    return 'You cannot decide a request you raised yourself. A different approver must do it.';
  return m;
}

import * as RT from '@radix-ui/react-tabs';
export function Tabs({
  tabs,
  defaultValue,
}: {
  tabs: { value: string; label: string; content: ReactNode }[];
  defaultValue?: string;
}) {
  return (
    <RT.Root defaultValue={defaultValue ?? tabs[0]?.value}>
      <RT.List
        className="mb-5 flex gap-1 overflow-x-auto border-b border-line"
        aria-label="Sections"
      >
        {tabs.map((t) => (
          <RT.Trigger
            key={t.value}
            value={t.value}
            className="min-h-11 whitespace-nowrap border-b-2 border-transparent px-4 py-2.5 text-sm font-semibold text-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand data-[state=active]:border-brand data-[state=active]:text-brand-deep dark:data-[state=active]:text-blue-300"
          >
            {t.label}
          </RT.Trigger>
        ))}
      </RT.List>
      {tabs.map((t) => (
        <RT.Content key={t.value} value={t.value} className="outline-none">
          {t.content}
        </RT.Content>
      ))}
    </RT.Root>
  );
}
