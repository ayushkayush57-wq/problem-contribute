import { ArrowRight, ChevronRight, Headset, MessageSquareText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { categoriesOf, categoryPath, useCategories } from '@/features/public/categories';
import { Logo } from './SiteHeader';
import { useI18n } from '@/lib/i18n/I18nProvider';
import './site-footer.css';

const col = (title: string, links: { label: string; to: string }[]) => (
  <nav aria-label={title}>
    <h2 className="font-display text-lg font-bold !text-white">{title}</h2>
    <ul className="mt-5 space-y-3">
      {links.map((l) => (
        <li key={l.to + l.label}>
          <Link
            to={l.to}
            className="text-[15px] text-[#c8d3f5] transition hover:translate-x-0.5 hover:text-white"
          >
            {l.label}
          </Link>
        </li>
      ))}
    </ul>
  </nav>
);

/** CTA banner that overlaps the top edge of the footer (after the reference), then the navy footer. */
export function SiteFooter() {
  const { categories, insuranceEnabled } = useCategories();
  const { t } = useI18n();
  const loans = categoriesOf(categories, 'LOAN');
  const popular = [
    'personal_loan',
    'home_loan',
    'business_loan',
    'car_loan',
    'education_loan',
    'gold_loan',
  ]
    .map((k) => loans.find((c) => c.key === k))
    .filter((c): c is NonNullable<typeof c> => !!c);
  const loanLinks = (popular.length ? popular : loans.slice(0, 6)).map((c) => ({
    label: c.label,
    to: categoryPath(c),
  }));
  const insurance = categoriesOf(categories, 'INSURANCE').slice(0, 5);

  return (
    <footer className="mt-8">
      {/* CTA banner: sits half over the white page, half over the navy footer */}
      <div className="relative">
        <div
          aria-hidden
          className="ft-navy absolute inset-x-0 bottom-0 top-1/2 rounded-t-[40px] sm:rounded-t-[56px]"
        />
        <div className="relative mx-auto grid max-w-7xl grid-cols-1 gap-5 px-4 sm:px-6 lg:grid-cols-[0.75fr_1.25fr] lg:px-8">
          <div
            className="ft-visual relative hidden overflow-hidden rounded-[28px] lg:block"
            aria-hidden
          >
            <img
              src="/how/couple.png"
              alt=""
              loading="lazy"
              className="absolute bottom-0 left-1/2 h-[92%] w-auto max-w-none -translate-x-1/2 object-contain drop-shadow-[0_16px_28px_rgb(2_8_30/.3)]"
            />
          </div>
          <div className="ft-cta rounded-[28px] px-7 py-10 shadow-[0_24px_60px_rgb(10_22_51/.14)] sm:px-12 sm:py-12">
            <p className="font-display text-3xl font-extrabold leading-tight text-[#0a1633] sm:text-5xl">
              Find the Right Loan, the Right Way
            </p>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-[#4a5675]">
              Compare personal, home, car and business loans and insurance from verified banks,
              NBFCs and insurers. Check your eligibility and enquire only where you choose.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to="/check-eligibility"
                className="inline-flex items-center gap-2 rounded-full bg-[#0a1633] px-7 py-3.5 font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#1a2a55]"
              >
                Check Eligibility <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link
                to="/loans"
                className="inline-flex items-center gap-2 rounded-full border-2 border-[#0a1633] px-6 py-3 font-bold text-[#0a1633] transition hover:bg-[#0a1633] hover:text-white"
              >
                Compare Loans
              </Link>
            </div>
          </div>
        </div>
      </div>

      <div className="ft-navy text-[#c8d3f5]">
        <div className="mx-auto max-w-7xl px-4 pb-10 pt-14 sm:px-6 lg:px-8">
          <div
            className={`grid grid-cols-2 gap-x-8 gap-y-10 md:grid-cols-3 ${insuranceEnabled ? 'lg:grid-cols-[1.5fr_repeat(4,1fr)]' : 'lg:grid-cols-[1.5fr_repeat(3,1fr)]'}`}
          >
            <div className="col-span-2 md:col-span-3 lg:col-span-1">
              <div className="ft-logo">
                <Logo className="h-12" />
              </div>
              <p className="mt-6 max-w-sm text-[15px] leading-relaxed">{t('footer.blurb')}</p>
              <Link
                to="/contact"
                className="mt-7 inline-flex items-center gap-2 rounded-full bg-[#1f5bff] py-2.5 pl-6 pr-2.5 font-bold text-white shadow-[0_10px_24px_rgb(31_91_255/.35)] transition hover:-translate-y-0.5 hover:bg-[#3d6dff]"
              >
                Get in Touch
                <span className="grid size-7 place-items-center rounded-full bg-white text-[#1f5bff]">
                  <ChevronRight className="size-4" aria-hidden />
                </span>
              </Link>
            </div>
            {col(t('footer.loans'), [...loanLinks, { label: t('nav.allLoans'), to: '/loans' }])}
            {insuranceEnabled &&
              col(t('footer.insurance'), [
                ...insurance.map((c) => ({ label: c.label, to: categoryPath(c) })),
                { label: t('nav.allInsurance'), to: '/insurance' },
              ])}
            {col(t('footer.tools'), [
              { label: 'EMI Calculator', to: '/calculators/emi' },
              { label: 'Check Eligibility', to: '/check-eligibility' },
              { label: t('nav.compareProducts'), to: '/compare' },
              { label: t('nav.rates'), to: '/rates' },
              { label: t('nav.lenders'), to: '/lenders' },
              { label: t('nav.allCalculators'), to: '/calculators' },
            ])}
            <div>
              {col(t('footer.company'), [
                { label: t('nav.about'), to: '/about' },
                { label: t('nav.faqs'), to: '/faqs' },
                { label: t('nav.glossary'), to: '/glossary' },
                { label: t('footer.partner'), to: '/portal/login' },
              ])}
              <h2 className="mt-9 font-display text-lg font-bold !text-white">Contact Us</h2>
              <ul className="mt-5 space-y-3 text-[15px]">
                <li>
                  <Link to="/contact" className="inline-flex items-center gap-2 hover:text-white">
                    <Headset className="size-4 text-[#8fb0ff]" aria-hidden /> Contact page
                  </Link>
                </li>
                <li>
                  <Link
                    to="/complaints"
                    className="inline-flex items-center gap-2 hover:text-white"
                  >
                    <MessageSquareText className="size-4 text-[#8fb0ff]" aria-hidden /> Complaints
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-14 space-y-3 border-t border-white/10 pt-8 text-xs leading-relaxed text-[#9aa7d6]">
            <p>
              <strong className="text-[#c8d3f5]">{t('footer.important')}</strong>{' '}
              {t('footer.disclaimer1')}
            </p>
            <p>{t('footer.disclaimer2')}</p>
            <p>
              Insurance listings are available only where enabled. Premiums are not quoted on this
              site; any premium shown is indicative and the insurer's quote applies.
            </p>
          </div>
          <div className="mt-6 flex flex-col gap-3 border-t border-white/10 pt-6 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p>
              &copy; {new Date().getFullYear()} Fincaploan. {t('footer.rights')}
            </p>
            <ul className="flex flex-wrap gap-x-6 gap-y-2">
              <li>
                <Link to="/privacy-policy" className="hover:text-white">
                  {t('nav.privacy')}
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-white">
                  {t('footer.terms')}
                </Link>
              </li>
              <li>
                <Link to="/contact" className="hover:text-white">
                  {t('nav.contact')}
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </footer>
  );
}
