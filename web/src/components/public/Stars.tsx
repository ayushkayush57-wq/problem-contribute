import { Star } from 'lucide-react';

/** Read-only star display. The numeric value is always available to assistive tech; colour is never the only signal. */
export function Stars({ value, size = 'size-4' }: { value: number; size?: string }) {
  return (
    <span
      className="inline-flex items-center gap-0.5"
      role="img"
      aria-label={`${value} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          aria-hidden
          className={`${size} ${i <= Math.round(value) ? 'fill-gold text-gold' : 'text-line'}`}
        />
      ))}
    </span>
  );
}

export interface RatingSummaryData {
  count: number;
  average: number | null;
  distribution: Record<string, number>;
  aggregateRatingEligible: boolean;
}

/** Average, count and distribution, computed server-side from approved reviews only. Renders nothing misleading at zero. */
export function RatingSummary({ summary }: { summary: RatingSummaryData }) {
  if (!summary.count || summary.average === null)
    return (
      <p className="text-sm text-muted">
        No reviews yet. Only customers with a completed application can leave a review.
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-6" data-testid="rating-summary">
      <div>
        <p className="text-4xl font-extrabold text-ink">
          {summary.average.toFixed(1)}
          <span className="text-base font-medium text-muted"> / 5</span>
        </p>
        <Stars value={summary.average} size="size-5" />
        <p className="mt-1 text-xs text-muted">
          {summary.count} verified review{summary.count === 1 ? '' : 's'}
        </p>
      </div>
      <dl className="min-w-48 flex-1 space-y-1 text-xs" aria-label="Rating distribution">
        {[5, 4, 3, 2, 1].map((n) => {
          const c = summary.distribution[String(n)] ?? 0;
          return (
            <div key={n} className="flex items-center gap-2">
              <dt className="w-10 shrink-0">{n} star</dt>
              <dd className="flex flex-1 items-center gap-2">
                <span className="h-2 flex-1 overflow-hidden rounded bg-surface-blue" aria-hidden>
                  <span
                    className="block h-full bg-warning"
                    style={{ width: `${(c / summary.count) * 100}%` }}
                  />
                </span>
                <span className="w-6 text-right tabular-nums">{c}</span>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
