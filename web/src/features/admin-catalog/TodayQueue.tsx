import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/admin/kit';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ADMIN_NAV } from '@/app/layouts/adminNav';
import { useToday } from '@/lib/admin/today';
import { cn } from '@/lib/utils';

/** Everything waiting on a human decision, most numerous first, each with a link to where it is resolved. */
export default function TodayQueue() {
  const q = useToday();
  const counters = q.data?.counters ?? [];
  const waiting = counters.filter((c) => c.count > 0).sort((a, b) => b.count - a.count);
  const clear = counters.filter((c) => c.count === 0);
  const sectionTitle = (k: string) => ADMIN_NAV.find((g) => g.key === k)?.title ?? k;

  return (
    <div>
      <PageHeader
        title="Today"
        description="Everything that is waiting on a decision. Counts come straight from the live tables."
      />
      {q.isLoading && (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      )}
      {q.error && (
        <EmptyState
          title="Could not load the queue"
          body="The counts could not be fetched. Try again in a moment."
        />
      )}
      {q.data && waiting.length === 0 && (
        <EmptyState
          icon={<CheckCircle2 className="size-8 text-success" aria-hidden />}
          title="Nothing is waiting"
          body={
            counters.length
              ? `All ${counters.length} queues you can see are empty.`
              : 'You do not have access to any queue yet.'
          }
        />
      )}
      {waiting.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2" aria-label="Waiting for a decision">
          {waiting.map((c) => (
            <li key={c.key}>
              <Link to={c.to} className="group block focus-visible:outline-2">
                <Card className="flex items-center gap-4 p-4 transition-colors group-hover:border-brand/40 group-hover:bg-surface-blue">
                  <span
                    className="grid min-w-14 place-items-center rounded-xl bg-grad-brand px-3 py-2 font-display text-2xl font-extrabold text-white"
                    aria-label={`${c.count} waiting`}
                  >
                    {c.count}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{c.label}</span>
                    <span className="text-xs text-muted">{sectionTitle(c.section)}</span>
                  </span>
                  <ArrowRight
                    className="size-5 text-muted transition-transform group-hover:translate-x-1"
                    aria-hidden
                  />
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {clear.length > 0 && waiting.length > 0 && (
        <section className="mt-8" aria-labelledby="clear-h">
          <h2 id="clear-h" className="mb-2 text-sm font-bold uppercase tracking-wider text-muted">
            Nothing waiting
          </h2>
          <ul className="flex flex-wrap gap-2">
            {clear.map((c) => (
              <li key={c.key}>
                <Link
                  to={c.to}
                  className={cn(
                    'inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-3 text-sm text-ink hover:border-brand/40',
                  )}
                >
                  {c.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
