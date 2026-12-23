import { useQuery } from '@tanstack/react-query';
import { fetchQuoteAvailability, quoteAvailabilityKey } from './api';
import type { Vertical } from './types';

/**
 * `available(v)` is true only once the server confirms an insurer can quote that vertical. While loading, or when the
 * check fails, quote entry points stay hidden: insurers listed from their published information cannot be quoted here.
 */
export function useQuoteAvailability() {
  const q = useQuery({
    queryKey: quoteAvailabilityKey,
    queryFn: fetchQuoteAvailability,
    staleTime: 5 * 60_000,
    meta: { silent: true },
  });
  return {
    loading: q.isLoading,
    settled: q.isSuccess || q.isError,
    available: (v: Vertical | null | undefined): boolean => !!v && !!q.data?.verticals?.[v],
    any: !!q.data && Object.values(q.data.verticals ?? {}).some(Boolean),
  };
}
