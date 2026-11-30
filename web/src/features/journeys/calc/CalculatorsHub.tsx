import { Link } from 'react-router-dom';
import { ArrowRight, Calculator, Info } from 'lucide-react';
import { Card } from '@/components/ui/primitives';
import { Seo } from '@/features/public/components/Seo';
import { useI18n } from '@/lib/i18n/I18nProvider';
import type { MessageKey } from '@/lib/i18n/locales/en';
import { CALCULATORS, CALC_GROUP_ORDER, type CalcGroup } from './defs';
import { useCalcMeta } from './api';
import { CalcBanner } from './CalcBanner';

const GROUP_KEY: Record<CalcGroup, MessageKey> = {
  loans: 'calc.group.loans', compare: 'calc.group.compare', tax: 'calc.group.tax', property: 'calc.group.property', cover: 'calc.group.cover',
};

export default function CalculatorsHub() {
  const { data } = useCalcMeta();
  const { t } = useI18n();
  return (
    <div className="pl-light">
      <Seo title="Loan, tax and cover calculators" description="EMI, part-payment, foreclosure, loan comparison, home loan eligibility, tax benefit, EMI vs rent, step-up EMI, health cover and motor IDV calculators. Illustrative only." canonical="/calculators" />
      <CalcBanner
        title={t('calc.hubTitle')}
        blurb={t('calc.hubIntro')}
        crumbs={[{ name: 'Home', to: '/' }, { name: t('calc.hubTitle') }]}
      />
      <div className="mx-auto max-w-6xl px-4 pb-10 pt-2 sm:px-6">
      {CALC_GROUP_ORDER.map((g) => {
        const items = CALCULATORS.filter((c) => c.group === g);
        if (!items.length) return null;
        return (
          <section key={g} className="mt-8" aria-labelledby={`grp-${g}`}>
            <h2 id={`grp-${g}`} className="mb-3 text-lg font-bold text-navy">{t(GROUP_KEY[g])}</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((c) => (
                <Link key={c.slug} to={`/calculators/${c.slug}`} className="group rounded-[var(--radius-card)] focus-visible:outline-2">
                  <Card className="h-full p-5 transition duration-200 group-hover:-translate-y-1 group-hover:border-brand/40 group-hover:shadow-pop">
                    <span className="grid size-11 place-items-center rounded-xl bg-grad-brand text-white shadow-md"><Calculator className="size-5" aria-hidden /></span>
                    <h3 className="mt-3 text-lg font-bold">{c.title}</h3>
                    <p className="mt-1 text-sm text-muted">{c.blurb}</p>
                    <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand">{t('calc.open')} <ArrowRight className="size-4" aria-hidden /></span>
                  </Card>
                </Link>))}
            </div>
          </section>
        );
      })}
      <Card className="mt-8 flex gap-3 p-5">
        <Info className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
        <div className="text-sm text-ink">
          <h2 className="font-bold text-navy">Why is there no insurance premium calculator?</h2>
          <p className="mt-1">An insurance premium depends on the insurer’s underwriting of your age, health and cover. It cannot be responsibly estimated by a generic formula, so we do not offer one. Premiums must come from an insurer-issued quote. The cover estimators above only suggest how much cover to think about.</p>
        </div>
      </Card>
      {data && <p className="mt-6 text-xs text-muted">{data.disclaimer} {data.rounding}</p>}
      </div>
    </div>
  );
}
