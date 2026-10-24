import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, type QueryKey } from '@tanstack/react-query';
import { page, type Page } from './client';

/** URL-backed filter state so lists are shareable, refresh-safe and back-button friendly. */
export function useUrlFilters<T extends Record<string, string>>(defaults: T) {
  const [sp, setSp] = useSearchParams();
  const values = Object.fromEntries(Object.keys(defaults).map((k) => [k, sp.get(k) ?? defaults[k]!])) as T;
  const set = useCallback((patch: Partial<Record<keyof T | 'page', string>>) => {
    setSp((prev) => {
      const n = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) { if (v === undefined || v === '' || v === (defaults as Record<string, string>)[k]) n.delete(k); else n.set(k, v); }
      if (!('page' in patch)) n.delete('page');
      return n;
    }, { replace: true });
  }, [setSp, defaults]);
  const pageNo = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  return { values, set, page: pageNo };
}

/** Server-paginated list query. */
export function usePagedQuery<T>(key: QueryKey, url: string, params: Record<string, unknown>, enabled = true) {
  return useQuery<Page<T>>({ queryKey: [...key, params], queryFn: () => page<T>(url, params), placeholderData: keepPreviousData, enabled });
}
