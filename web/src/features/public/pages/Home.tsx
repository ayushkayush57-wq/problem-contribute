import { useQuery } from '@tanstack/react-query';
import { GitCompareArrows } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getLenders, getCategoryRates, dk } from '@/features/discovery/api';
import { Reveal } from '@/components/public/Reveal';
import { HomeMockTop } from './HomeMock';
import { HomeCalculators, HomeHowItWorks, HomeWhy } from './HomeTools';
import { Button } from '@/components/ui/button';
import { getFaqs, listContent, listProducts, pk } from '../api';
import { categoriesOf, useCategories } from '../categories';
import { FaqAccordion } from '../components/Accordion';
import { ProductCard } from '../components/ProductCard';
import { ProviderLogo } from '../components/ProviderLogo';
import { Seo } from '../components/Seo';
import {
  CardSkeletons,
  Container,
  Disclosure,
  INDICATIVE_NOTICE,
  SectionHead,
} from '../components/ui';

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
                className="card-premium flex min-h-28 min-w-0 flex-col items-center justify-center gap-2 p-3 text-center"
              >
                <ProviderLogo name={l.name} logoUrl={l.logoUrl} size="md" decorative />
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
  const { categories } = useCategories();

  return (
    <>
      <Seo
        title="Compare loans and insurance"
        description="Discover and compare loans and insurance products with provider-supplied details, then send a single enquiry."
        canonical="/"
      />
      <HomeMockTop />
      <div className="hm-rest">
        <section className="hm-light section-y">
          <Container>
            <span className="text-xs font-bold uppercase tracking-[.18em] text-brand">Featured</span>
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
        <section className="py-14">
          <Container>
            <div className="bg-grad-hero relative grid grid-cols-1 items-center gap-8 overflow-hidden rounded-[28px] p-8 text-white shadow-pop md:grid-cols-2 md:p-14">
              <div>
                <GitCompareArrows className="size-8 text-accent" aria-hidden />
                <h2 className="mt-3 text-3xl font-extrabold !text-white">Compare side by side</h2>
                <p className="mt-3 text-slate-200">
                  Add 2 to 4 products from the same category and see where they differ, and where
                  they are the same. Anything a provider has not supplied is shown as "Not
                  supplied", never as zero.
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

        <HomeCalculators />
        <HomeHowItWorks />

        <HomeWhy />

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
            {INDICATIVE_NOTICE} Calculators and comparisons are illustrative and are not an offer or
            a recommendation.
          </Disclosure>
        </Container>
      </div>
    </>
  );
}
