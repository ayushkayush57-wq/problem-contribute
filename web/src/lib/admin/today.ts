import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api/client';

export interface TodayCounter {
  key: string;
  label: string;
  count: number;
  to: string;
  section: string;
}
export interface TodayData {
  counters: TodayCounter[];
  total: number;
}

/** Live counts of things waiting on a human. Refreshed every minute; a failure just hides the badges. */
export function useToday() {
  return useQuery({
    queryKey: ['admin', 'today'],
    queryFn: () => get<TodayData>('/admin/today'),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: 1,
  });
}

export const countFor = (d: TodayData | undefined, key: string | undefined): number =>
  (key && d?.counters.find((c) => c.key === key)?.count) || 0;
