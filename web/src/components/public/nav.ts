import { Calculator, FileText, GitCompareArrows, HelpCircle, Home, Info, Landmark, Mail, ShieldCheck, TrendingDown, UserRound, type LucideIcon } from 'lucide-react';
import { categoriesOf, categoryPath, type CategoryInfo } from '@/features/public/categories';

export interface NavLink { label: string; to: string; blurb?: string; icon?: LucideIcon }
export interface NavMenu { id: string; label: string; to: string; intro: string; links: NavLink[] }

/** Menus built from live categories; Insurance only appears when the API reports it enabled. */
export function buildNav(categories: readonly CategoryInfo[], insuranceEnabled: boolean): NavMenu[] {
  return NAV_BASE(categories).filter((m) => m.id !== 'insurance' || insuranceEnabled);
}

const NAV_BASE = (categories: readonly CategoryInfo[]): NavMenu[] => [
  { id: 'loans', label: 'Loans', to: '/loans', intro: 'Browse loan products supplied by providers.', links: [...categoriesOf(categories, 'LOAN').map((c) => ({ label: c.label, to: categoryPath(c), blurb: c.blurb, icon: c.icon })), { label: 'All loans', to: '/loans', icon: Landmark }] },
  { id: 'insurance', label: 'Insurance', to: '/insurance', intro: 'Insurance listings appear only where available.', links: [...categoriesOf(categories, 'INSURANCE').map((c) => ({ label: c.label, to: categoryPath(c), blurb: c.blurb, icon: c.icon })), { label: 'All insurance', to: '/insurance', icon: ShieldCheck }] },
  { id: 'calculators', label: 'Calculators', to: '/calculators/emi', intro: 'Plan before you borrow.', links: [
    { label: 'EMI calculator', to: '/calculators/emi', blurb: 'Monthly instalment, interest and total payable.', icon: Calculator },
    { label: 'Affordability', to: '/calculators/affordability', blurb: 'How much EMI and principal fits your income.', icon: UserRound },
    { label: 'Balance transfer', to: '/calculators/balance-transfer', blurb: 'Check whether switching lenders could help.', icon: TrendingDown },
    { label: 'Term cover', to: '/calculators/term-cover', blurb: 'A starting point for life cover.', icon: ShieldCheck },
  ] },
  { id: 'compare', label: 'Compare', to: '/compare', intro: 'Compare 2 to 4 products from the same category side by side.', links: [
    { label: 'Compare products', to: '/compare', blurb: 'Add products with the Compare button on any listing.', icon: GitCompareArrows },
    { label: 'Browse all products', to: '/products', icon: Home },
  ] },
  { id: 'learn', label: 'Learn', to: '/learn', intro: 'Answers and information.', links: [
    { label: 'Guides and articles', to: '/learn', blurb: 'Editorial guides from our team.', icon: FileText },
    { label: 'FAQs', to: '/faqs', blurb: 'Common questions, answered.', icon: HelpCircle },
    { label: 'About us', to: '/about', icon: Info },
    { label: 'Contact', to: '/contact', icon: Mail },
    { label: 'Privacy policy', to: '/privacy-policy', icon: FileText },
  ] },
];
