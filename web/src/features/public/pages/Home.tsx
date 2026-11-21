import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  BadgeCheck,
  BellOff,
  Gauge,
  Landmark,
  Lock,
  ShieldHalf,
  Wallet,
  Calculator,
  ClipboardList,
  GitCompareArrows,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getLenders, getCategoryRates, dk } from '@/features/discovery/api';
import { Reveal } from '@/components/public/Reveal';
import { Card } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { getFaqs, listContent, listProducts, pk } from '../api';
import { categoriesOf, categoryPath, useCategories, type CategoryInfo } from '../categories';
import { FaqAccordion } from '../components/Accordion';
import { ProductCard } from '../components/ProductCard';
import { Seo } from '../components/Seo';
import { useI18n } from '@/lib/i18n/I18nProvider';
import {
  CardSkeletons,
  Container,
  Disclosure,
  INDICATIVE_NOTICE,
  SectionHead,
} from '../components/ui';

function Hero() {
  const nav = useNavigate();
  const reduce = useReducedMotion();
  const { t } = useI18n();
  const { categories, insuranceEnabled } = useCategories();
  const [chosen, setCat] = useState('');
  const cat = chosen || categories[0]?.key || '';
  const [amount, setAmount] = useState('');
  const [city, setCity] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const sp = new URLSearchParams();
    if (amount.trim()) sp.set('amount', amount.trim());
    if (city.trim()) sp.set('city', city.trim());
    const c = categories.find((x) => x.key === cat);
    const qs = sp.toString();
    nav(`${c ? categoryPath(c) : '/loans'}${qs ? `?${qs}` : ''}`);
  };
  return (
    <section className="hero-dark relative isolate overflow-hidden bg-grad-hero">
      <div className="hero-grid pointer-events-none absolute inset-0 -z-10" aria-hidden="true" />
      <span className="hero-orb hero-orb-a pub-float" aria-hidden="true" />
      <span className="hero-orb hero-orb-b pub-float" aria-hidden="true" />
      <Container className="relative grid grid-cols-1 items-center gap-12 py-16 lg:grid-cols-[1.1fr_1fr] lg:py-28">
        <div className="pub-enter min-w-0">
          <p className="glass-dark inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold">
            <SlidersHorizontal className="size-3.5 text-accent" aria-hidden />
            {t('hero.badge')}
          </p>
          <h1 className="mt-6 text-4xl font-extrabold leading-[1.08] tracking-tight !text-white sm:text-5xl lg:text-6xl">
            {t('hero.title')}
          </h1>
          <p className="mt-5 max-w-xl text-lg text-slate-200">{t('hero.body')}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild variant="accent" size="lg" className="glow-btn rounded-full">
              <Link to="/loans">
                {t('hero.explore')}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="lg"
              className="glass-dark rounded-full hover:bg-white/20"
            >
              <Link to="/calculators/emi">{t('hero.tryEmi')}</Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="lg"
              className="glass-dark rounded-full hover:bg-white/20"
            >
              <Link to="/check-eligibility">Check your eligibility</Link>
            </Button>
          </div>
        </div>
        <div className="min-w-0 space-y-3">
          <nav
            aria-label="Quick start"
            className="glass-dark flex flex-wrap gap-1 rounded-full p-1"
          >
            {[
              ['/loans', 'Loans', Wallet],
              ...(insuranceEnabled ? [['/insurance', 'Insurance', ShieldHalf]] : []),
              ['/credit-score', 'Credit score', Gauge],
            ].map(([to, label, I]) => {
              const Icon = I as typeof Wallet;
              return (
                <Link
                  key={String(to)}
                  to={String(to)}
                  className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
                >
                  <Icon className="size-4" aria-hidden />
                  {String(label)}
                </Link>
              );
            })}
          </nav>
          <motion.form
            initial={reduce ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            onSubmit={submit}
            className="relative min-w-0 rounded-3xl border border-white/20 bg-surface p-6 shadow-pop ring-8 ring-white/10 sm:p-8"
            aria-label="Find a product"
          >
            <h2 className="text-xl font-bold sm:text-2xl">{t('hero.formTitle')}</h2>
            <div className="mt-4 space-y-3">
              <label className="block text-sm font-medium text-navy">
                {t('hero.productType')}
                <select
                  value={cat}
                  onChange={(e) => setCat(e.target.value)}
                  className="field mt-1 h-12 w-full rounded-xl border border-line bg-surface-alt px-3 text-sm text-ink"
                >
                  <optgroup label="Loans">
                    {categoriesOf(categories, 'LOAN').map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </optgroup>
                  {insuranceEnabled && (
                    <optgroup label="Insurance">
                      {categoriesOf(categories, 'INSURANCE').map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-sm font-medium text-navy">
                  {t('hero.amount')}
                  <input
                    inputMode="numeric"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="e.g. 500000"
                    className="field mt-1 h-12 w-full rounded-xl border border-line bg-surface-alt px-3 text-sm text-ink"
                  />
                </label>
                <label className="block text-sm font-medium text-navy">
                  {t('hero.city')}
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Pune"
                    className="field mt-1 h-12 w-full rounded-xl border border-line bg-surface-alt px-3 text-sm text-ink"
                  />
                </label>
              </div>
              <Button
                type="submit"
                variant="accent"
                size="lg"
                className="glow-btn w-full rounded-xl"
              >
                <Search className="size-4" aria-hidden />
                {t('hero.show')}
              </Button>
            </div>
            <p className="mt-3 text-xs text-muted">{t('hero.note')}</p>
          </motion.form>
        </div>
      </Container>
    </section>
  );
}

function TrustBar() {
  const items: [typeof Lock, string][] = [
    [Lock, 'Your data is encrypted'],
    [BadgeCheck, 'Shared only with your consent'],
    [BellOff, 'No spam calls'],
    [Wallet, 'Free to use'],
  ];
  return (
    <section className="border-b border-line bg-surface-alt" aria-label="Our promises">
      <Container>
        <ul className="grid grid-cols-1 gap-3 py-5 sm:grid-cols-2 lg:grid-cols-4">
          {items.map(([I, t]) => (
            <li key={t} className="flex min-w-0 items-center gap-3 text-sm font-semibold text-navy">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-green text-accent-deep">
                <I className="size-5" aria-hidden />
              </span>
              {t}
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

function LenderStrip() {
  const q = useQuery({ queryKey: dk.lenders, queryFn: getLenders, staleTime: 5 * 60_000 });
  const list = (q.data ?? []).slice(0, 12);
  if (list.length === 0) return null;
  return (
    <section className="section-y">
      <Container>
        <SectionHead
          title="Lenders and insurers on Fincaploan"
          action={
            <Link to="/lenders" className="u-link text-sm font-semibold text-brand">
              All lenders
            </Link>
          }
        />
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {list.map((l, i) => (
            <Reveal as="li" key={l.slug} index={i}>
              <Link
                to={`/lenders/${l.slug}`}
                className="card-premium flex min-h-20 min-w-0 flex-col items-center justify-center gap-1 p-3 text-center"
              >
                <Landmark className="size-5 text-brand" aria-hidden />
                <span className="line-clamp-2 break-words text-sm font-bold text-navy">
                  {l.name}
                </span>
              </Link>
            </Reveal>
          ))}
        </ul>
      </Container>
    </section>
  );
}

function RatesStrip({ categoryKey }: { categoryKey: string | undefined }) {
  const q = useQuery({
    queryKey: dk.rates(categoryKey ?? ''),
    queryFn: () => getCategoryRates(categoryKey!),
    enabled: !!categoryKey,
    staleTime: 5 * 60_000,
  });
  const rows = (q.data?.lenders ?? []).filter((x) => x.minRateBps != null).slice(0, 4);
  if (rows.length === 0) return null;
  const pct = (b: number) => `${(b / 100).toFixed(2)}%`;
  return (
    <section className="section-y bg-surface-alt">
      <Container>
        <SectionHead
          title="Indicative rates"
          sub={`${q.data?.category.name ?? ''}: provider-supplied, indicative.`}
          action={
            <Link to={`/rates/${categoryKey}`} className="u-link text-sm font-semibold text-brand">
              All rates
            </Link>
          }
        />
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {rows.map((x, i) => (
            <Reveal as="li" key={x.lender.name} index={i}>
              <div className="card-premium h-full min-w-0 p-5">
                <p className="truncate text-sm font-semibold text-muted">{x.lender.name}</p>
                <p className="text-grad mt-2 text-3xl font-extrabold">
                  {pct(x.minRateBps!)}
                  {x.maxRateBps != null && x.maxRateBps !== x.minRateBps ? (
                    <span className="text-lg"> to {pct(x.maxRateBps)}</span>
                  ) : null}
                </p>
              </div>
            </Reveal>
          ))}
        </ul>
      </Container>
    </section>
  );
}

function CategoryGrid({
  categories,
  vertical,
  title,
  sub,
  loading,
}: {
  categories: readonly CategoryInfo[];
  vertical: 'LOAN' | 'INSURANCE';
  title: string;
  sub: string;
  loading?: boolean;
}) {
  const list = categoriesOf(categories, vertical);
  // Reserve the section's height while categories load so the content below does not jump (CLS).
  if (list.length === 0)
    return loading ? (
      <section className="py-14" aria-hidden>
        <Container>
          <div className="h-[26rem] sm:h-[20rem]" />
        </Container>
      </section>
    ) : null;
  return (
    <section className="section-y">
      <Container>
        <SectionHead
          title={title}
          sub={sub}
          action={
            <Link
              to={vertical === 'LOAN' ? '/loans' : '/insurance'}
              className="u-link text-sm font-semibold text-brand"
            >
              View all
            </Link>
          }
        />
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {list.map((c, i) => (
            <Reveal as="li" key={c.key} index={i}>
              <Link to={categoryPath(c)} className="card-premium group flex h-full gap-4 p-5">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-surface-blue text-brand transition group-hover:bg-grad-brand group-hover:text-white">
                  <c.icon className="size-5" aria-hidden />
                </span>
                <span>
                  <span className="block font-bold text-navy">{c.label}</span>
                  <span className="mt-1 block text-sm text-muted">{c.blurb}</span>
                </span>
              </Link>
            </Reveal>
          ))}
        </ul>
      </Container>
    </section>
  );
}

export default function Home() {
  const featured = useQuery({
    queryKey: pk.products({ pageSize: 6 }),
    queryFn: () => listProducts({ pageSize: 6 }),
  });
  const faqs = useQuery({ queryKey: pk.faqs(), queryFn: () => getFaqs() });
  const learnQuery = { type: 'ARTICLE', pageSize: 3 } as const;
  const learn = useQuery({
    queryKey: pk.contentList(learnQuery),
    queryFn: () => listContent(learnQuery),
    staleTime: 5 * 60_000,
  });
  const articles = learn.data?.items ?? [];
  const { categories, insuranceEnabled, isLoading: categoriesLoading } = useCategories();
  const insuranceListed = categoriesOf(categories, 'INSURANCE').reduce(
    (n, c) => n + c.productCount,
    0,
  );

  return (
    <>
      <Seo
        title="Compare loans and insurance"
        description="Discover and compare loans and insurance products with provider-supplied details, then send a single enquiry."
        canonical="/"
      />
      <Hero />
      <TrustBar />
      <CategoryGrid
        loading={categoriesLoading}
        categories={categories}
        vertical="LOAN"
        title="Popular loan categories"
        sub="Pick a category to see the products currently listed."
      />

      <section className="section-y bg-surface-alt">
        <Container>
          <SectionHead
            title="Featured products"
            sub="Shown in editorial order. This is not a ranking or a recommendation."
            action={
              <Link to="/products" className="u-link text-sm font-semibold text-brand">
                Browse all
              </Link>
            }
          />
          {featured.isLoading ? (
            <CardSkeletons n={3} />
          ) : featured.isError || !featured.data?.items.length ? (
            <p className="rounded-xl border border-dashed border-line bg-surface p-8 text-center text-sm text-muted">
              {featured.isError
                ? 'Products could not be loaded right now.'
                : 'No products are listed right now.'}
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {featured.data.items.map((p, i) => (
                <Reveal as="li" key={p.slug} index={i}>
                  <ProductCard product={p} />
                </Reveal>
              ))}
            </ul>
          )}
        </Container>
      </section>

      <LenderStrip />
      <RatesStrip categoryKey={categoriesOf(categories, 'LOAN')[0]?.key} />
      {insuranceEnabled && (
        <CategoryGrid
          categories={categories}
          vertical="INSURANCE"
          title="Insurance categories"
          sub="Insurance is listed only where available."
        />
      )}
      {insuranceEnabled && insuranceListed === 0 && (
        <Container>
          <p className="-mt-6 mb-6 text-sm text-muted">
            Insurance products are not available right now.
          </p>
        </Container>
      )}

      <section className="py-14">
        <Container>
          <div className="bg-grad-hero relative grid grid-cols-1 items-center gap-8 overflow-hidden rounded-[28px] p-8 text-white shadow-pop md:grid-cols-2 md:p-14">
            <div>
              <GitCompareArrows className="size-8 text-accent" aria-hidden />
              <h2 className="mt-3 text-3xl font-extrabold !text-white">Compare side by side</h2>
              <p className="mt-3 text-slate-200">
                Add 2 to 4 products from the same category and see where they differ, and where they
                are the same. Anything a provider has not supplied is shown as "Not supplied", never
                as zero.
              </p>
              <Button asChild variant="accent" className="mt-5">
                <Link to="/compare">Open compare</Link>
              </Button>
            </div>
            <ul className="grid gap-3 text-sm">
              {[
                'Differences highlighted row by row',
                'Shareable link to your comparison',
                'Order is yours, not a ranking',
              ].map((t) => (
                <li key={t} className="glass-dark rounded-2xl p-4">
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </section>

      <section className="pb-6">
        <Container>
          <SectionHead title="Calculators" sub="Illustrative estimates to help you plan." />
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['EMI calculator', '/calculators/emi', 'Monthly instalment and total interest.'],
              ['Affordability', '/calculators/affordability', 'What EMI fits your income.'],
              [
                'Balance transfer',
                '/calculators/balance-transfer',
                'See if moving a loan could help.',
              ],
              ['Term cover', '/calculators/term-cover', 'A starting point for life cover.'],
            ].map(([t, to, b], i) => (
              <Reveal as="li" key={to} index={i}>
                <Link to={to!} className="card-premium block h-full p-5">
                  <span className="flex size-11 items-center justify-center rounded-xl bg-surface-green text-accent-deep">
                    <Calculator className="size-5" aria-hidden />
                  </span>
                  <span className="mt-3 block font-bold text-navy">{t}</span>
                  <span className="mt-1 block text-sm text-muted">{b}</span>
                </Link>
              </Reveal>
            ))}
          </ul>
        </Container>
      </section>

      <section className="section-y">
        <Container>
          <SectionHead title="How it works" />
          <ol className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {[
              [
                Search,
                'Discover',
                'Browse categories or search by product name and narrow by city or amount.',
              ],
              [
                GitCompareArrows,
                'Compare',
                'Put similar products side by side using the details providers have supplied.',
              ],
              [
                ClipboardList,
                'Enquire',
                'Send one enquiry. The provider decides on eligibility and final terms.',
              ],
            ].map(([I, t, b], i) => {
              const Icon = I as typeof Search;
              return (
                <Reveal as="li" key={String(t)} index={i}>
                  <Card className="card-premium h-full p-7">
                    <span className="bg-grad-brand flex size-10 items-center justify-center rounded-full font-bold text-white">
                      {i + 1}
                    </span>
                    <Icon className="mt-4 size-6 text-brand" aria-hidden />
                    <h3 className="mt-2 text-lg font-bold">{String(t)}</h3>
                    <p className="mt-1 text-sm text-muted">{String(b)}</p>
                  </Card>
                </Reveal>
              );
            })}
          </ol>
        </Container>
      </section>

      <section className="bg-surface-green section-y">
        <Container>
          <SectionHead title="Why use Fincaploan" />
          <ul className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {[
              [
                'Provider-supplied details',
                'We show figures as supplied by providers, with the source and the date they were last verified.',
              ],
              [
                'No hidden ranking',
                'Products are listed in editorial order or the order you choose. Nothing is ranked as "best".',
              ],
              ['Honest gaps', 'If a detail is not supplied we say so instead of guessing.'],
            ].map(([t, b], i) => (
              <Reveal as="li" key={t} index={i}>
                <div className="flex gap-3">
                  <ShieldCheck className="mt-1 size-6 shrink-0 text-accent-deep" aria-hidden />
                  <div>
                    <h3 className="font-bold">{t}</h3>
                    <p className="mt-1 text-sm">{b}</p>
                  </div>
                </div>
              </Reveal>
            ))}
          </ul>
        </Container>
      </section>

      {articles.length > 0 && (
        <section className="section-y">
          <Container>
            <SectionHead
              title="Learn"
              sub="Guides from our editorial team."
              action={
                <Link to="/learn" className="u-link text-sm font-semibold text-brand">
                  All guides
                </Link>
              }
            />
            <ul className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {articles.map((a, i) => (
                <Reveal as="li" key={a.slug} index={i}>
                  <Link to={`/content/${a.slug}`} className="card-premium block h-full p-5">
                    <h3 className="font-bold text-navy">{a.title}</h3>
                    {a.excerpt && (
                      <p className="mt-2 line-clamp-3 text-sm text-muted">{a.excerpt}</p>
                    )}
                  </Link>
                </Reveal>
              ))}
            </ul>
          </Container>
        </section>
      )}

      {faqs.data && faqs.data.length > 0 && (
        <section className="section-y">
          <Container className="max-w-3xl">
            <SectionHead
              title="Frequently asked questions"
              action={
                <Link to="/faqs" className="u-link text-sm font-semibold text-brand">
                  All FAQs
                </Link>
              }
            />
            <FaqAccordion
              items={faqs.data
                .slice(0, 6)
                .map((f, i) => ({ id: String(i), q: f.question, a: f.answer }))}
            />
          </Container>
        </section>
      )}

      <Container className="pb-4">
        <Disclosure>
          {INDICATIVE_NOTICE} Calculators and comparisons are illustrative and are not an offer or a
          recommendation.
        </Disclosure>
      </Container>
    </>
  );
}
