import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth/AuthProvider';
import { cn } from '@/lib/utils';
import { getSaved, pk, saveProduct, unsaveProduct } from '../api';

export function useSaved() {
  const { principal } = useAuth();
  const isCustomer = principal?.type === 'CUSTOMER';
  const q = useQuery({
    queryKey: pk.saved,
    queryFn: getSaved,
    enabled: isCustomer,
    staleTime: 60_000,
  });
  return { isCustomer, slugs: new Set((q.data ?? []).map((s) => s.slug)) };
}

/** Customer-only; anonymous visitors are taken to login. */
export function SaveButton({
  slug,
  label = false,
  className,
}: {
  slug: string;
  label?: boolean;
  className?: string;
}) {
  const { isCustomer, slugs } = useSaved();
  const qc = useQueryClient();
  const nav = useNavigate();
  const loc = useLocation();
  const saved = slugs.has(slug);
  const m = useMutation({
    mutationFn: () => (saved ? unsaveProduct(slug) : saveProduct(slug)),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: pk.saved });
      toast.success(saved ? 'Removed from saved products' : 'Saved to your account');
    },
  });
  const onClick = () => {
    if (!isCustomer) {
      toast.info('Log in to save products');
      nav(`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`);
      return;
    }
    m.mutate();
  };
  const Icon = saved ? BookmarkCheck : Bookmark;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={m.isPending}
      aria-pressed={isCustomer ? saved : undefined}
      className={cn(
        'inline-flex min-h-11 min-w-11 justify-center items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-sm font-semibold text-navy transition hover:border-brand hover:bg-surface-blue active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50',
        saved && 'border-brand text-brand',
        className,
      )}
    >
      <Icon className="size-4" aria-hidden />
      {label ? (
        saved ? (
          'Saved'
        ) : (
          'Save'
        )
      ) : (
        <span className="sr-only">{saved ? 'Remove from saved' : 'Save product'}</span>
      )}
    </button>
  );
}
