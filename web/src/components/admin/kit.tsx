import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { locate } from '@/app/layouts/adminNav';
import { Helmet } from 'react-helmet-async';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ErrorState } from '@/components/feedback/feedback';
import { titleCase } from '@/lib/formatting';
import { cn } from '@/lib/utils';

export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs: breadcrumbsProp,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  breadcrumbs?: { label: string; to?: string }[];
}) {
  // A page that passes no breadcrumbs gets "Section / Page" from the admin navigation, so every page has one.
  const { pathname } = useLocation();
  const here = breadcrumbsProp ? null : locate(pathname);
  const breadcrumbs =
    breadcrumbsProp ??
    (here
      ? [
          { label: here.group.title, to: here.group.items[0]?.to },
          { label: here.item.label, to: here.item.to === pathname ? undefined : here.item.to },
        ]
      : undefined);
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-line/70 pb-5">
      <Helmet>
        <title>{`${title} · Fincaploan Admin`}</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>
      <div className="min-w-0">
        {breadcrumbs && (
          <nav
            aria-label="Breadcrumb"
            className="mb-2 flex flex-wrap items-center gap-1 text-xs font-medium text-muted"
          >
            {breadcrumbs.map((b, i) => (
              <span key={i} className="inline-flex items-center gap-1">
                {b.to ? (
                  <Link className="rounded hover:text-brand hover:underline" to={b.to}>
                    {b.label}
                  </Link>
                ) : (
                  <span className="text-ink">{b.label}</span>
                )}
                {i < breadcrumbs.length - 1 && (
                  <ChevronRight className="size-3 opacity-60" aria-hidden />
                )}
              </span>
            ))}
          </nav>
        )}
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-navy sm:text-[1.75rem]">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

const TONES: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  APPROVED: 'success',
  ACTIVE: 'success',
  PUBLISHED: 'success',
  COMPLETED: 'success',
  VALID: 'success',
  VERIFIED: 'success',
  PAID: 'success',
  CONFIRMED: 'success',
  APPLIED: 'success',
  RESOLVED: 'success',
  PAYABLE: 'success',
  OK: 'success',
  PENDING: 'warning',
  PENDING_REVIEW: 'warning',
  IN_REVIEW: 'warning',
  UNDER_REVIEW: 'warning',
  UNDER_VALIDATION: 'warning',
  PENDING_APPROVAL: 'warning',
  REQUESTED: 'warning',
  SUBMITTED: 'warning',
  PAUSED: 'warning',
  SCHEDULED: 'info',
  PROCESSING: 'info',
  OPEN: 'warning',
  INVITED: 'info',
  VERIFICATION_PENDING: 'warning',
  UPLOADED: 'info',
  DRAFT: 'neutral',
  REJECTED: 'danger',
  FAILED: 'danger',
  SUSPENDED: 'danger',
  TERMINATED: 'danger',
  REVERSED: 'danger',
  CANCELLED: 'danger',
  INVALID: 'danger',
  INFECTED: 'danger',
  DUPLICATE: 'warning',
};
/** Text label always accompanies colour so status is never colour-only. */
export const StatusBadge = ({ status }: { status: string | null | undefined }) =>
  status ? (
    <Badge tone={TONES[status] ?? 'neutral'}>{titleCase(status)}</Badge>
  ) : (
    <span className="text-muted">—</span>
  );

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'right';
}
export function DataTable<T>({
  columns,
  rows,
  loading,
  error,
  onRetry,
  rowKey,
  empty,
  onRowClick,
  caption,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  rowKey: (r: T) => string;
  empty?: ReactNode;
  onRowClick?: (r: T) => void;
  caption?: string;
}) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (!loading && rows && rows.length === 0)
    return (
      <>
        {empty ?? (
          <EmptyState title="Nothing here yet" body="No records match the current filters." />
        )}
      </>
    );
  return (
    <Card className="overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[640px] text-left text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="border-b border-line bg-surface-alt text-[11px] uppercase tracking-wider text-muted">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  'whitespace-nowrap px-4 py-3 font-bold',
                  c.align === 'right' && 'text-right',
                  c.className,
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {loading && !rows
            ? Array.from({ length: 6 }, (_, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key} className="px-4 py-3">
                      <Skeleton />
                    </td>
                  ))}
                </tr>
              ))
            : rows?.map((r) => (
                <tr
                  key={rowKey(r)}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (e) => {
                          if (e.key === 'Enter') onRowClick(r);
                        }
                      : undefined
                  }
                  tabIndex={onRowClick ? 0 : undefined}
                  className={cn(
                    !onRowClick && 'hover:bg-surface-alt/70',
                    onRowClick &&
                      'cursor-pointer transition-colors hover:bg-surface-blue/60 focus-visible:bg-surface-blue/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand',
                  )}
                >
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        'px-4 py-3 align-middle',
                        c.align === 'right' && 'text-right',
                        c.className,
                      )}
                    >
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
    </Card>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize)
    return total ? (
      <p className="mt-3 text-xs text-muted">
        {total} result{total === 1 ? '' : 's'}
      </p>
    ) : null;
  return (
    <nav
      aria-label="Pagination"
      className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm"
    >
      <span className="text-muted">
        Page {page} of {pages} · {total.toLocaleString('en-IN')} results
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="size-4" />
          Prev
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </nav>
  );
}

/** Debounced search box: filtering happens on the server, never over a locally loaded list. */
export function SearchBox({
  value,
  onChange,
  placeholder = 'Search…',
  label = 'Search',
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  label?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => v !== value && onChange(v), 350);
    return () => clearTimeout(t);
  }, [v, value, onChange]);
  return (
    <div className="relative min-w-0">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
      <Input
        aria-label={label}
        value={v}
        onChange={(e) => setV(e.target.value)}
        placeholder={placeholder}
        className="pl-9 shadow-sm"
      />
    </div>
  );
}

export function FilterSelect({
  label,
  value,
  onChange,
  options,
  all = 'All',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[] | { value: string; label: string }[];
  all?: string;
}) {
  const opts = options.map((o) => (typeof o === 'string' ? { value: o, label: titleCase(o) } : o));
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink shadow-sm outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/20"
      >
        <option value="">{all}</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, ...rest }: ConfirmProps) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title}>
      {open && <ConfirmBody onOpenChange={onOpenChange} {...rest} />}
    </Modal>
  );
}
interface ConfirmProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: (reason?: string) => void;
  reason?: { label: string; min?: number; max?: number };
}
// Body is only mounted while open, so the reason field resets on every open without an effect.
function ConfirmBody({
  onOpenChange,
  body,
  confirmLabel = 'Confirm',
  danger,
  onConfirm,
  loading,
  reason,
}: Omit<ConfirmProps, 'open' | 'title'>) {
  const [text, setText] = useState('');
  const bad = !!reason && text.trim().length < (reason.min ?? 1);
  return (
    <div className="space-y-5">
      {body && <div className="text-sm text-ink">{body}</div>}
      {reason && (
        <label className="block text-sm font-medium text-navy">
          {reason.label}
          <textarea
            value={text}
            maxLength={reason.max}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            className="mt-1.5 w-full rounded-xl border border-line bg-surface p-3 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
          {reason.min && (
            <span className="text-xs font-normal text-muted">
              At least {reason.min} characters.
            </span>
          )}
        </label>
      )}
      <div className="flex flex-wrap justify-end gap-2 border-t border-line/70 pt-4">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          loading={loading}
          disabled={bad}
          onClick={() => onConfirm(reason ? text.trim() : undefined)}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</dt>
    <dd className="mt-1 break-words text-sm font-medium text-ink">{children ?? '—'}</dd>
  </div>
);
export const DetailGrid = ({ children }: { children: ReactNode }) => (
  <dl className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
);

/**
 * The one KPI tile. Admin, growth and partner-portal screens used three near-identical copies (same gradient bar, label,
 * figure and hint, differing only in type scale and hover); they now render this one. `tone` colours the figure.
 */
export function KpiTile({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'danger' | 'success' | 'warning';
}) {
  return (
    <Card className="relative min-w-0 overflow-hidden p-4 transition-all hover:-translate-y-0.5 hover:shadow-pop motion-reduce:transition-none sm:p-5">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-grad-brand" />
      <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</p>
      <p
        className={cn(
          'mt-1.5 break-words font-display text-2xl font-extrabold tabular-nums',
          tone === 'danger'
            ? 'text-danger'
            : tone === 'success'
              ? 'text-success'
              : tone === 'warning'
                ? 'text-warning'
                : 'text-ink',
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );
}
