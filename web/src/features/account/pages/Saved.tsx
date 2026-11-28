import { Link } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, EmptyState } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatBps, formatPaiseCompact } from '@/lib/formatting';
import { CategoryArt } from '@/features/public/components/ProviderLogo';
import { acc, getProductCard, getSaved, unsave } from '../api';
import { ListSkeleton, Page } from './common';

export default function Saved() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: acc.saved, queryFn: getSaved });
  const cards = useQueries({
    queries: (q.data ?? []).map((s) => ({
      queryKey: acc.product(s.slug),
      queryFn: () => getProductCard(s.slug),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const remove = useMutation({
    mutationFn: unsave,
    onSuccess: () => {
      toast.success('Removed from saved products');
      void qc.invalidateQueries({ queryKey: acc.saved });
    },
  });
  return (
    <Page
      title="Saved products"
      description="Products you saved. A product disappears here if the provider withdraws it."
    >
      {q.isLoading ? (
        <ListSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<Bookmark className="size-8 text-brand" />}
          title="Nothing saved yet"
          body="Save products while browsing to find them here."
          action={
            <Button asChild>
              <Link to="/loans">Browse loans</Link>
            </Button>
          }
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {q.data.map((s, i) => {
            const c = cards[i];
            const p = c?.data;
            return (
              <li key={s.slug}>
                <Card className="flex h-full flex-col gap-2 p-5">
                  <div className="flex items-center gap-3">
                    {p && (
                      <CategoryArt
                        categoryKey={p.category.key}
                        vertical={p.category.vertical}
                        className="size-14 shrink-0 rounded-xl"
                        imgClassName="p-1.5"
                      />
                    )}
                    <Link
                      to={`/products/${s.slug}`}
                      className="min-w-0 text-lg font-bold text-ink hover:underline"
                    >
                      {p?.name ?? s.name}
                    </Link>
                  </div>
                  {c?.isLoading ? (
                    <p className="text-sm text-muted">Loading details…</p>
                  ) : p ? (
                    <>
                      <p className="text-sm text-muted">
                        {p.provider.name} · {p.category.name}
                      </p>
                      {p.summary && <p className="line-clamp-2 text-sm text-ink">{p.summary}</p>}
                      {p.loan && (
                        <p className="text-sm text-ink">
                          {p.loan.minRateBps !== null && (
                            <>Rate from {formatBps(p.loan.minRateBps)} · </>
                          )}
                          {p.loan.maxAmountMinor && (
                            <>up to {formatPaiseCompact(p.loan.maxAmountMinor)}</>
                          )}
                          <span className="text-xs text-muted"> (indicative)</span>
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-muted">
                      Details are currently unavailable for this product.
                    </p>
                  )}
                  <div className="mt-auto flex flex-wrap gap-2 pt-2">
                    <Button asChild size="sm">
                      <Link to={`/enquire/${s.slug}`}>Enquire</Link>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      loading={remove.isPending && remove.variables === s.slug}
                      onClick={() => remove.mutate(s.slug)}
                      aria-label={`Remove ${s.name} from saved`}
                    >
                      <Trash2 className="size-4" aria-hidden />
                      Remove
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
