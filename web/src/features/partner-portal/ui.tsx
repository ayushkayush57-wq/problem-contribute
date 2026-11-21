import { useState, type ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Copy, Check } from 'lucide-react';
import { toast } from 'sonner';
import type { SlaState } from './types';

export function PHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-line/70 pb-5">
      <Helmet>
        <title>{`${title} · Fincaploan Partner Portal`}</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>
      <div className="min-w-0">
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

export function QView({
  q,
  children,
  rows = 3,
}: {
  q: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  children: ReactNode;
  rows?: number;
}) {
  if (q.isPending)
    return (
      <div className="space-y-3" role="status" aria-label="Loading">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-16" />
        ))}
      </div>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />;
  return <>{children}</>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Card className="relative min-w-0 overflow-hidden p-4 transition-all hover:-translate-y-0.5 hover:shadow-pop motion-reduce:transition-none">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-grad-brand opacity-80" />
      <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1.5 break-words font-display text-2xl font-extrabold text-navy">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );
}

const SLA_LABEL: Record<
  SlaState,
  { text: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }
> = {
  NONE: { text: 'No timer', tone: 'neutral' },
  OPEN: { text: 'On track', tone: 'info' },
  DUE_SOON: { text: 'Due soon', tone: 'warning' },
  BREACHED: { text: 'Breached', tone: 'danger' },
  MET: { text: 'Met', tone: 'success' },
  MET_LATE: { text: 'Met late', tone: 'warning' },
};
/** Text label always accompanies the colour. */
export const SlaBadge = ({ state }: { state: SlaState }) => (
  <Badge tone={SLA_LABEL[state].tone}>{SLA_LABEL[state].text}</Badge>
);

export const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${v}%`;
export const hrs = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${v} h`;

export function CopyBtn({ text, label = 'Copy' }: { text: string; label?: string }) {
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
          toast.error('Could not copy. Select the text and copy it manually.');
        }
      }}
    >
      {done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {done ? 'Copied' : label}
    </Button>
  );
}

export const idem = () => crypto.randomUUID();
/** Rupees (user input) to integer paise without float drift for typical 2-decimal amounts. */
export const rupeesInputToPaise = (v: string): number | null => {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(v.trim())) return null;
  const [w, f = ''] = v.trim().split('.');
  return Number(w) * 100 + Number(f.padEnd(2, '0'));
};
export const readFile = (f: File): Promise<string> =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error('Could not read file'));
    r.readAsText(f);
  });
