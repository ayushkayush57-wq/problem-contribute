import { Link } from 'react-router-dom';
import { categoriesOf, categoryPath, useCategories } from '@/features/public/categories';
import { Logo } from './SiteHeader';

const col = (title: string, links: { label: string; to: string }[]) => (
  <nav aria-label={title}>
    <h2 className="font-display text-sm font-bold text-white">{title}</h2>
    <ul className="mt-3 space-y-2 text-sm">{links.map((l) => <li key={l.to + l.label}><Link to={l.to} className="u-link text-slate-300 hover:text-white">{l.label}</Link></li>)}</ul>
  </nav>
);

export function SiteFooter() {
  const { categories, insuranceEnabled } = useCategories();
  return (
    <footer className="mt-20 bg-navy text-slate-300">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className={`grid gap-10 md:grid-cols-2 ${insuranceEnabled ? 'lg:grid-cols-[1.4fr_repeat(4,1fr)]' : 'lg:grid-cols-[1.4fr_repeat(3,1fr)]'}`}>
          <div>
            <div className="inline-block rounded-xl bg-white px-3 py-2"><Logo className="h-8" /></div>
            <p className="mt-4 max-w-xs text-sm">Fincaploan helps you discover and compare financial products and send an enquiry to the provider. We are not the lender or insurer.</p>
          </div>
          {col('Loans', [...categoriesOf(categories, 'LOAN').map((c) => ({ label: c.label, to: categoryPath(c) })), { label: 'All loans', to: '/loans' }])}
          {insuranceEnabled && col('Insurance', [...categoriesOf(categories, 'INSURANCE').map((c) => ({ label: c.label, to: categoryPath(c) })), { label: 'All insurance', to: '/insurance' }])}
          {col('Tools', [{ label: 'EMI calculator', to: '/calculators/emi' }, { label: 'Affordability', to: '/calculators/affordability' }, { label: 'Balance transfer', to: '/calculators/balance-transfer' }, { label: 'Term cover', to: '/calculators/term-cover' }, { label: 'Compare products', to: '/compare' }])}
          {col('Company', [{ label: 'About', to: '/about' }, { label: 'Contact', to: '/contact' }, { label: 'FAQs', to: '/faqs' }, { label: 'Privacy policy', to: '/privacy-policy' }, { label: 'Terms', to: '/terms' }, { label: 'Partner with us', to: '/portal/login' }])}
        </div>
        <div className="mt-10 space-y-3 border-t border-white/10 pt-6 text-xs leading-relaxed text-slate-400">
          <p><strong className="text-slate-200">Important information.</strong> Product details shown on this site, including interest rates, fees, cover and eligibility, are supplied by providers and are indicative. Final terms are decided by the provider and are subject to their approval. Submitting an enquiry does not guarantee a loan, policy or any particular rate.</p>
          <p>Where shown, "last verified" dates indicate when the listed figures were last checked; they may have changed since. Comparisons are shown in the order you choose and are not a ranking or recommendation. Calculators give illustrative estimates only.</p>
          <p>Insurance listings are available only where enabled. Premiums are not quoted on this site; any premium shown is indicative and the insurer's quote applies.</p>
          <p>Please read the <Link to="/privacy-policy" className="underline">privacy policy</Link> and <Link to="/terms" className="underline">terms</Link> before sharing personal information.</p>
          <p>&copy; {new Date().getFullYear()} Fincaploan. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
