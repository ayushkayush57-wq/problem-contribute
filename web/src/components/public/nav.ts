import { BookA, Building, Calculator, FileText, GitCompareArrows, HelpCircle, Home, Info, Landmark, LineChart, Mail, ShieldCheck, TrendingDown, UserRound, type LucideIcon } from 'lucide-react';
import { categoriesOf, categoryPath, type CategoryInfo } from '@/features/public/categories';
import { translate } from '@/lib/i18n/core';
import type { MessageKey } from '@/lib/i18n/locales/en';

export interface NavLink { label: string; to: string; blurb?: string; icon?: LucideIcon }
export interface NavFeature { img: string; title: string; text: string }
export interface NavMenu { id: string; label: string; to: string; intro: string; links: NavLink[]; feature?: NavFeature }

/** Right-hand image card per menu (photos already used on the site; Unsplash License). */
const FEATURES: Record<string, NavFeature> = {
  loans: { img: '/popular/home.jpg', title: 'Every Loan. One Place.', text: 'Compare personal, home, car, business and gold loans from verified banks and NBFCs.' },
  insurance: { img: '/banners/home.jpg', title: 'Protect What Matters.', text: 'Compare health, term, motor and travel insurance plans side by side.' },
  calculators: { img: '/how/side.jpg', title: 'Plan Before You Apply.', text: 'Free calculators for EMI, eligibility, part-payment and tax benefits.' },
  compare: { img: '/popular/car.jpg', title: 'Compare With Confidence.', text: 'Rates, fees and tenures as providers supply them, never ranked as “best”.' },
  learn: { img: '/banners/education.jpg', title: 'Borrow Smarter.', text: 'Plain-language guides, a finance glossary and answers to common questions.' },
};
type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Menus built from live categories; Insurance only appears when the API reports it enabled. */
export function buildNav(categories: readonly CategoryInfo[], insuranceEnabled: boolean, t: T = (k, v) => translate(null, k, v)): NavMenu[] {
  return NAV_BASE(categories, t)
    .filter((m) => m.id !== 'insurance' || insuranceEnabled)
    .map((m) => ({ ...m, feature: FEATURES[m.id] }));
}

const NAV_BASE = (categories: readonly CategoryInfo[], t: T): NavMenu[] => [
  { id: 'loans', label: t('nav.loans'), to: '/loans', intro: t('nav.loansIntro'), links: [...categoriesOf(categories, 'LOAN').map((c) => ({ label: c.label, to: categoryPath(c), blurb: c.blurb, icon: c.icon })), { label: t('nav.allLoans'), to: '/loans', icon: Landmark }] },
  { id: 'insurance', label: t('nav.insurance'), to: '/insurance', intro: t('nav.insuranceIntro'), links: [...categoriesOf(categories, 'INSURANCE').map((c) => ({ label: c.label, to: categoryPath(c), blurb: c.blurb, icon: c.icon })), { label: t('nav.allInsurance'), to: '/insurance', icon: ShieldCheck }] },
  { id: 'calculators', label: t('nav.calculators'), to: '/calculators', intro: t('nav.calcIntro'), links: [
    { label: 'EMI calculator', to: '/calculators/emi', blurb: 'Monthly instalment, interest and total payable.', icon: Calculator },
    { label: 'Affordability', to: '/calculators/affordability', blurb: 'How much EMI and principal fits your income.', icon: UserRound },
    { label: 'Part-payment', to: '/calculators/prepayment', blurb: 'Interest saved by paying extra.', icon: TrendingDown },
    { label: 'Home loan eligibility', to: '/calculators/home-loan-eligibility', blurb: 'Income and LTV based estimate.', icon: Home },
    { label: 'Loan comparison', to: '/calculators/loan-comparison', blurb: 'Total cost and APR of up to 3 loans.', icon: GitCompareArrows },
    { label: 'Tax benefit', to: '/calculators/tax-benefit', blurb: '80C, 24(b) and 80E (old regime).', icon: FileText },
    { label: t('nav.allCalculators'), to: '/calculators', icon: Calculator },
  ] },
  { id: 'compare', label: t('nav.compare'), to: '/compare', intro: t('nav.compareIntro'), links: [
    { label: t('nav.compareProducts'), to: '/compare', blurb: 'Add products with the Compare button on any listing.', icon: GitCompareArrows },
    { label: t('nav.lenders'), to: '/lenders', blurb: 'Lender profiles, rates and contact details.', icon: Building },
    { label: t('nav.rates'), to: '/rates', blurb: 'Advertised rate ranges by lender, with history.', icon: LineChart },
    { label: t('nav.browseAll'), to: '/products', icon: Home },
  ] },
  { id: 'learn', label: t('nav.learn'), to: '/learn', intro: t('nav.learnIntro'), links: [
    { label: t('nav.guides'), to: '/learn', blurb: 'Editorial guides from our team.', icon: FileText },
    { label: t('nav.glossary'), to: '/glossary', blurb: 'Plain-language finance terms.', icon: BookA },
    { label: t('nav.faqs'), to: '/faqs', blurb: 'Common questions, answered.', icon: HelpCircle },
    { label: t('nav.about'), to: '/about', icon: Info },
    { label: t('nav.contact'), to: '/contact', icon: Mail },
    { label: t('nav.privacy'), to: '/privacy-policy', icon: FileText },
  ] },
];
