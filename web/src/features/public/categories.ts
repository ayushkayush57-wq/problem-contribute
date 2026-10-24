import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Building2, Car, Coins, GraduationCap, HeartPulse, Home, ShieldCheck, User, Landmark, type LucideIcon } from 'lucide-react';
import { getCategories, pk } from './api';
import type { ApiCategory, Vertical } from './types';

export interface CategoryInfo {
  key: string; label: string; vertical: Vertical; icon: LucideIcon; blurb: string;
  productCount: number; sortOrder: number; attributes: ApiCategory['attributes'];
}

/**
 * PRESENTATION ONLY, keyed by backend `category.key`. Which categories exist (and their names,
 * verticals, order, product counts) comes from `GET /categories`; an entry here merely supplies an
 * icon and a blurb. Categories without an entry get a generic icon and no blurb.
 */
const PRESENTATION: Record<string, { icon: LucideIcon; blurb: string }> = {
  personal_loan: { icon: User, blurb: 'Unsecured loans for planned or unplanned expenses.' },
  home_loan: { icon: Home, blurb: 'Finance to buy, build or renovate a home.' },
  business_loan: { icon: Briefcase, blurb: 'Working capital and growth funding for businesses.' },
  gold_loan: { icon: Coins, blurb: 'Borrow against gold ornaments you already own.' },
  loan_against_property: { icon: Building2, blurb: 'Larger amounts secured by residential or commercial property.' },
  car_loan: { icon: Car, blurb: 'Finance for new and used vehicles.' },
  education_loan: { icon: GraduationCap, blurb: 'Funding for tuition and study costs.' },
  term_insurance: { icon: ShieldCheck, blurb: 'Pure life cover for your family.' },
  health_insurance: { icon: HeartPulse, blurb: 'Cover for hospital and medical expenses.' },
};
const FALLBACK_ICON = Landmark;

export const toCategoryInfo = (c: ApiCategory): CategoryInfo => ({
  key: c.key, label: c.name, vertical: c.vertical, sortOrder: c.sortOrder, productCount: c.productCount, attributes: c.attributes,
  icon: PRESENTATION[c.key]?.icon ?? FALLBACK_ICON, blurb: PRESENTATION[c.key]?.blurb ?? '',
});
export const categoriesOf = (list: readonly CategoryInfo[], v: Vertical) => list.filter((c) => c.vertical === v);
export const categoryByKey = (list: readonly CategoryInfo[], key: string) => list.find((c) => c.key === key);
export const categoryPath = (c: { key: string; vertical: Vertical }) => c.vertical === 'INSURANCE' ? `/insurance/${c.key}` : c.vertical === 'LOAN' ? `/loans/${c.key}` : `/category/${c.key}`;

/**
 * Live categories. `insuranceEnabled` is false until the API says otherwise (and when the request
 * fails), so Insurance navigation is never shown on a guess.
 */
export function useCategories() {
  const q = useQuery({ queryKey: pk.categories, queryFn: getCategories, staleTime: 5 * 60_000 });
  const categories = useMemo(() => (q.data?.categories ?? []).map(toCategoryInfo), [q.data]);
  return { categories, insuranceEnabled: q.data?.insuranceEnabled ?? false, isLoading: q.isLoading, isError: q.isError };
}
