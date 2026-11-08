import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, get, http, type Envelope } from '@/lib/api/client';
import { DEFAULT_LIMITS, type Limits } from './lib';

export interface CalcMeta { versions: Record<string, string>; limits: Limits; disclaimer: string; rounding: string }
export const useCalcMeta = () => useQuery({ queryKey: ['calc', 'meta'], queryFn: () => get<CalcMeta>('/calculators/meta'), staleTime: 3_600_000, retry: 1 });
export const useLimits = (): Limits => useCalcMeta().data?.limits ?? DEFAULT_LIMITS;

export interface EmiResult { version: string; emiMinor: number; totalInterestMinor: number; totalPayableMinor: number; disclaimer: string }
export interface ScheduleRow { month: number; emiMinor: number; principalMinor: number; interestMinor: number; closingBalanceMinor: number }
export interface ScheduleResult extends EmiResult { rows: ScheduleRow[] }
export interface AffordabilityResult { version: string; maxEmiMinor: number; maxPrincipalMinor: number; assumptions: string[]; disclaimer: string }
export interface BalanceTransferResult { version: string; currentEmiMinor: number; newEmiMinor: number; currentTotalPayableMinor: number; newTotalPayableMinor: number; transferCostsMinor: number; netSavingsMinor: number; worthConsidering: boolean; assumptions: string[]; disclaimer: string }
export interface TermCoverResult { version: string; suggestedCoverMinor: number; incomeMultipleUsed: number; yearsToRetirement: number; assumptions: string[]; disclaimer: string }

export interface CalcState<R> { data: R | null; error: ApiError | null; loading: boolean }

/**
 * Debounced POST with cancellation of the superseded in-flight request.
 * `body === null` means inputs are invalid: nothing is sent and any stale result is cleared.
 */
export function useCalculation<R>(path: string, body: object | null, delayMs = 350): CalcState<R> {
  const [settled, setSettled] = useState<{ key: string; data: R | null; error: ApiError | null } | null>(null);
  const key = body ? `${path}|${JSON.stringify(body)}` : null;
  const bodyJson = body ? JSON.stringify(body) : null;
  useEffect(() => {
    if (key === null || bodyJson === null) return;
    const c = new AbortController();
    const t = setTimeout(() => {
      http.post<Envelope<R>>(path, JSON.parse(bodyJson) as object, { signal: c.signal })
        .then((r) => { if (!c.signal.aborted) setSettled({ key, data: r.data.data, error: null }); })
        .catch((e: unknown) => { if (!c.signal.aborted) setSettled({ key, data: null, error: e instanceof ApiError ? e : null }); });
    }, delayMs);
    return () => { clearTimeout(t); c.abort(); };
  }, [path, key, bodyJson, delayMs]);
  if (key === null) return { data: null, error: null, loading: false };
  const fresh = settled?.key === key;
  // Keep showing the previous result (dimmed) while the next request is in flight.
  return { data: settled?.data ?? null, error: fresh ? settled.error : null, loading: !fresh };
}

/** Server-declared presentation used by every E10 calculator (see src/modules/calculators/calculators.tools.ts). */
export type Metric =
  | { kind: 'money'; minor: number } | { kind: 'percentBps'; bps: number } | { kind: 'months'; n: number }
  | { kind: 'number'; n: number; suffix?: string } | { kind: 'text'; text: string };
export interface ViewStat { label: string; value: Metric }
export interface ViewChart { type: 'bar' | 'line' | 'area'; title: string; xKey: string; series: { key: string; label: string }[]; data: Record<string, number | string>[]; money: boolean }
export interface ViewTable { title: string; columns: { key: string; label: string; money?: boolean }[]; rows: Record<string, number | string>[] }
export interface ViewSpec { headline: ViewStat; stats: ViewStat[]; verdict?: string; chart?: ViewChart; table?: ViewTable }
export interface ViewResult { version: string; view: ViewSpec; assumptions: string[]; disclaimer: string; taxYear?: string }
