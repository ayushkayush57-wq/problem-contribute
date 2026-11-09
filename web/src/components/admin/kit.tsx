import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ErrorState } from '@/components/feedback/feedback';
import { titleCase } from '@/lib/formatting';
import { cn } from '@/lib/utils';

export function PageHeader({ title, description, actions, breadcrumbs }: { title: string; description?: string; actions?: ReactNode; breadcrumbs?: { label: string; to?: string }[] }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <Helmet><title>{`${title} · Fincaploan Admin`}</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <div>
        {breadcrumbs && <nav aria-label="Breadcrumb" className="mb-1 flex gap-1 text-xs text-muted">{breadcrumbs.map((b, i) => <span key={i}>{b.to ? <Link className="hover:underline" to={b.to}>{b.label}</Link> : b.label}{i < breadcrumbs.length - 1 && ' /'}</span>)}</nav>}
        <h1 className="text-2xl font-extrabold">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

const TONES: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  APPROVED: 'success', ACTIVE: 'success', PUBLISHED: 'success', COMPLETED: 'success', VALID: 'success', VERIFIED: 'success', PAID: 'success', CONFIRMED: 'success', APPLIED: 'success', RESOLVED: 'success', PAYABLE: 'success', OK: 'success',
  PENDING: 'warning', PENDING_REVIEW: 'warning', IN_REVIEW: 'warning', UNDER_REVIEW: 'warning', UNDER_VALIDATION: 'warning', PENDING_APPROVAL: 'warning', REQUESTED: 'warning', SUBMITTED: 'warning', PAUSED: 'warning', SCHEDULED: 'info', PROCESSING: 'info', OPEN: 'warning', INVITED: 'info', VERIFICATION_PENDING: 'warning', UPLOADED: 'info', DRAFT: 'neutral',
  REJECTED: 'danger', FAILED: 'danger', SUSPENDED: 'danger', TERMINATED: 'danger', REVERSED: 'danger', CANCELLED: 'danger', INVALID: 'danger', INFECTED: 'danger', DUPLICATE: 'warning',
};
/** Text label always accompanies colour so status is never colour-only. */
export const StatusBadge = ({ status }: { status: string | null | undefined }) => status ? <Badge tone={TONES[status] ?? 'neutral'}>{titleCase(status)}</Badge> : <span className="text-muted">—</span>;

export interface Column<T> { key: string; header: string; cell: (row: T) => ReactNode; className?: string; align?: 'right' }
export function DataTable<T>({ columns, rows, loading, error, onRetry, rowKey, empty, onRowClick, caption }: { columns: Column<T>[]; rows: T[] | undefined; loading?: boolean; error?: unknown; onRetry?: () => void; rowKey: (r: T) => string; empty?: ReactNode; onRowClick?: (r: T) => void; caption?: string }) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (!loading && rows && rows.length === 0) return <>{empty ?? <EmptyState title="Nothing here yet" body="No records match the current filters." />}</>;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="border-b border-line bg-surface-blue/60 text-xs uppercase tracking-wide text-muted">
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={cn('px-4 py-3 font-semibold', c.align === 'right' && 'text-right', c.className)}>{c.header}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {loading && !rows ? Array.from({ length: 6 }, (_, i) => <tr key={i}>{columns.map((c) => <td key={c.key} className="px-4 py-3"><Skeleton /></td>)}</tr>)
            : rows?.map((r) => (
              <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r); } : undefined} tabIndex={onRowClick ? 0 : undefined} className={cn(onRowClick && 'cursor-pointer hover:bg-surface-blue/60 focus-visible:bg-surface-blue/60')}>
                {columns.map((c) => <td key={c.key} className={cn('px-4 py-3 align-middle', c.align === 'right' && 'text-right', c.className)}>{c.cell(r)}</td>)}
              </tr>))}
        </tbody>
      </table>
    </Card>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return total ? <p className="mt-3 text-xs text-muted">{total} result{total === 1 ? '' : 's'}</p> : null;
  return (
    <nav aria-label="Pagination" className="mt-4 flex items-center justify-between text-sm">
      <span className="text-muted">Page {page} of {pages} · {total.toLocaleString('en-IN')} results</span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft className="size-4" />Prev</Button>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next<ChevronRight className="size-4" /></Button>
      </div>
    </nav>
  );
}

/** Debounced search box: filtering happens on the server, never over a locally loaded list. */
export function SearchBox({ value, onChange, placeholder = 'Search…', label = 'Search' }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => v !== value && onChange(v), 350); return () => clearTimeout(t); }, [v, value, onChange]);
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <Input aria-label={label} value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} className="pl-9" />
    </div>
  );
}

export function FilterSelect({ label, value, onChange, options, all = 'All' }: { label: string; value: string; onChange: (v: string) => void; options: string[] | { value: string; label: string }[]; all?: string }) {
  const opts = options.map((o) => typeof o === 'string' ? { value: o, label: titleCase(o) } : o);
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink">
        <option value="">{all}</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, ...rest }: ConfirmProps) {
  return <Modal open={open} onOpenChange={onOpenChange} title={title}>{open && <ConfirmBody onOpenChange={onOpenChange} {...rest} />}</Modal>;
}
interface ConfirmProps { open: boolean; onOpenChange: (o: boolean) => void; title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean; onConfirm: (reason?: string) => void; reason?: { label: string; min?: number; max?: number } }
// Body is only mounted while open, so the reason field resets on every open without an effect.
function ConfirmBody({ onOpenChange, body, confirmLabel = 'Confirm', danger, onConfirm, loading, reason }: Omit<ConfirmProps, 'open' | 'title'>) {
  const [text, setText] = useState('');
  const bad = !!reason && text.trim().length < (reason.min ?? 1);
  return (
    <div className="space-y-4">
      {body && <div className="text-sm text-ink">{body}</div>}
      {reason && (
        <label className="block text-sm font-medium text-navy">{reason.label}
          <textarea value={text} maxLength={reason.max} onChange={(e) => setText(e.target.value)} rows={3} className="mt-1.5 w-full rounded-xl border border-line bg-surface p-3 text-sm" />
          {reason.min && <span className="text-xs font-normal text-muted">At least {reason.min} characters.</span>}
        </label>)}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={loading} disabled={bad} onClick={() => onConfirm(reason ? text.trim() : undefined)}>{confirmLabel}</Button>
      </div>
    </div>
  );
}

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div><dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt><dd className="mt-0.5 text-sm text-ink">{children ?? '—'}</dd></div>
);
export const DetailGrid = ({ children }: { children: ReactNode }) => <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>;
