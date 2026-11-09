import { Link } from 'react-router-dom';
import { categoriesOf, categoryPath, useCategories } from '@/features/public/categories';
import { Logo } from './SiteHeader';
import { useI18n } from '@/lib/i18n/I18nProvider';

const col = (title: string, links: { label: string; to: string }[]) => (
  <nav aria-label={title}>
    <h2 className="font-display text-sm font-bold text-white">{title}</h2>
    <ul className="mt-3 space-y-2 text-sm">{links.map((l) => <li key={l.to + l.label}><Link to={l.to} className="u-link text-slate-300 hover:text-white">{l.label}</Link></li>)}</ul>
  </nav>
);

export function SiteFooter() {
  const { categories, insuranceEnabled } = useCategories();
  const { t } = useI18n();
  return (
    <footer className="mt-20 bg-navy text-slate-300">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className={`grid grid-cols-1 gap-10 md:grid-cols-2 ${insuranceEnabled ? 'lg:grid-cols-[1.4fr_repeat(4,1fr)]' : 'lg:grid-cols-[1.4fr_repeat(3,1fr)]'}`}>
          <div>
            <div className="inline-block rounded-xl bg-white px-3 py-2"><Logo className="h-8" /></div>
            <p className="mt-4 max-w-xs text-sm">{t('footer.blurb')}</p>
          </div>
          {col(t('footer.loans'), [...categoriesOf(categories, 'LOAN').map((c) => ({ label: c.label, to: categoryPath(c) })), { label: t('nav.allLoans'), to: '/loans' }])}
          {insuranceEnabled && col(t('footer.insurance'), [...categoriesOf(categories, 'INSURANCE').map((c) => ({ label: c.label, to: categoryPath(c) })), { label: t('nav.allInsurance'), to: '/insurance' }])}
          {col(t('footer.tools'), [{ label: 'EMI calculator', to: '/calculators/emi' }, { label: 'Affordability', to: '/calculators/affordability' }, { label: 'Part-payment', to: '/calculators/prepayment' }, { label: 'Tax benefit', to: '/calculators/tax-benefit' }, { label: t('nav.allCalculators'), to: '/calculators' }, { label: t('nav.compareProducts'), to: '/compare' }, { label: t('nav.rates'), to: '/rates' }, { label: t('nav.lenders'), to: '/lenders' }, { label: t('nav.glossary'), to: '/glossary' }])}
          {col(t('footer.company'), [{ label: t('nav.about'), to: '/about' }, { label: t('nav.contact'), to: '/contact' }, { label: t('nav.faqs'), to: '/faqs' }, { label: t('nav.privacy'), to: '/privacy-policy' }, { label: t('footer.terms'), to: '/terms' }, { label: t('footer.partner'), to: '/portal/login' }, { label: 'Complaints', to: '/complaints' }])}
        </div>
        <div className="mt-10 space-y-3 border-t border-white/10 pt-6 text-xs leading-relaxed text-slate-400">
          <p><strong className="text-slate-200">{t('footer.important')}</strong> {t('footer.disclaimer1')}</p>
          <p>{t('footer.disclaimer2')}</p>
          <p>Insurance listings are available only where enabled. Premiums are not quoted on this site; any premium shown is indicative and the insurer's quote applies.</p>
          <p>Please read the <Link to="/privacy-policy" className="underline">privacy policy</Link> and <Link to="/terms" className="underline">terms</Link> before sharing personal information.</p>
          <p>&copy; {new Date().getFullYear()} Fincaploan. {t('footer.rights')}</p>
        </div>
      </div>
    </footer>
  );
}
