import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Calculator, ClipboardList, GitCompareArrows, Search, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Reveal } from '@/components/public/Reveal';
import { Card } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { getFaqs, listContent, listProducts, pk } from '../api';
import { categoriesOf, categoryPath, useCategories, type CategoryInfo } from '../categories';
import { FaqAccordion } from '../components/Accordion';
import { ProductCard } from '../components/ProductCard';
import { Seo } from '../components/Seo';
import { CardSkeletons, Container, Disclosure, INDICATIVE_NOTICE, SectionHead } from '../components/ui';

function Hero() {
  const nav = useNavigate(); const reduce = useReducedMotion();
  const { categories, insuranceEnabled } = useCategories(); const [chosen, setCat] = useState(''); const cat = chosen || categories[0]?.key || ''; const [amount, setAmount] = useState(''); const [city, setCity] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const sp = new URLSearchParams(); if (amount.trim()) sp.set('amount', amount.trim()); if (city.trim()) sp.set('city', city.trim());
    const c = categories.find((x) => x.key === cat);
    const qs = sp.toString();
    nav(`${c ? categoryPath(c) : '/loans'}${qs ? `?${qs}` : ''}`);
  };
  return (
    <section className="hero-bg overflow-hidden">
      <Container className="grid items-center gap-10 py-14 lg:grid-cols-[1.1fr_1fr] lg:py-20">
        <div className="pub-enter">
          <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-brand-deep"><SlidersHorizontal className="size-3.5" aria-hidden />Discover and compare financial products</p>
          <h1 className="mt-5 text-4xl font-extrabold leading-tight sm:text-5xl">Find the loan or cover that fits your plan</h1>
          <p className="mt-4 max-w-xl text-lg text-muted">Browse provider-supplied details side by side, check what you may need to qualify, and send one enquiry when you are ready. We show what providers publish, with the date it was last verified.</p>
          <div className="mt-6 flex flex-wrap gap-3"><Button asChild size="lg"><Link to="/loans">Explore loans<ArrowRight className="size-4" aria-hidden /></Link></Button><Button asChild variant="outline" size="lg"><Link to="/calculators/emi">Try the EMI calculator</Link></Button><Button asChild variant="outline" size="lg"><Link to="/check-eligibility">Check your eligibility</Link></Button></div>
        </div>
        <motion.form initial={reduce ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.1 }} onSubmit={submit} className="rounded-3xl border border-line bg-surface p-6 shadow-pop" aria-label="Find a product">
          <h2 className="text-xl font-bold">What are you looking for?</h2>
          <div className="mt-4 space-y-3">
            <label className="block text-sm font-medium text-navy">Product type
              <select value={cat} onChange={(e) => setCat(e.target.value)} className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm">
                <optgroup label="Loans">{categoriesOf(categories, 'LOAN').map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>
                {insuranceEnabled && <optgroup label="Insurance">{categoriesOf(categories, 'INSURANCE').map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>}
              </select></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-navy">Amount (₹, optional)<input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 500000" className="mt-1 h-11 w-full rounded-xl border border-line px-3 text-sm" /></label>
              <label className="block text-sm font-medium text-navy">City (optional)<input value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Pune" className="mt-1 h-11 w-full rounded-xl border border-line px-3 text-sm" /></label>
            </div>
            <Button type="submit" variant="accent" size="lg" className="w-full"><Search className="size-4" aria-hidden />Show products</Button>
          </div>
          <p className="mt-3 text-xs text-muted">Amount applies to loans only. Nothing is submitted until you send an enquiry.</p>
        </motion.form>
      </Container>
    </section>
  );
}

function CategoryGrid({ categories, vertical, title, sub, loading }: { categories: readonly CategoryInfo[]; vertical: 'LOAN' | 'INSURANCE'; title: string; sub: string; loading?: boolean }) {
  const list = categoriesOf(categories, vertical);
  // Reserve the section's height while categories load so the content below does not jump (CLS).
  if (list.length === 0) return loading ? <section className="py-14" aria-hidden><Container><div className="h-[26rem] sm:h-[20rem]" /></Container></section> : null;
  return (
    <section className="py-14"><Container>
      <SectionHead title={title} sub={sub} action={<Link to={vertical === 'LOAN' ? '/loans' : '/insurance'} className="u-link text-sm font-semibold text-brand">View all</Link>} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {list.map((c, i) => (
          <Reveal as="li" key={c.key} index={i}>
            <Link to={categoryPath(c)} className="hover-lift flex h-full gap-4 rounded-2xl border border-line bg-surface p-5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-blue text-brand"><c.icon className="size-5" aria-hidden /></span>
              <span><span className="block font-bold text-navy">{c.label}</span><span className="mt-1 block text-sm text-muted">{c.blurb}</span></span>
            </Link>
          </Reveal>
        ))}
      </ul>
    </Container></section>
  );
}

export default function Home() {
  const featured = useQuery({ queryKey: pk.products({ pageSize: 6 }), queryFn: () => listProducts({ pageSize: 6 }) });
  const faqs = useQuery({ queryKey: pk.faqs(), queryFn: () => getFaqs() });
  const learnQuery = { type: 'ARTICLE', pageSize: 3 } as const;
  const learn = useQuery({ queryKey: pk.contentList(learnQuery), queryFn: () => listContent(learnQuery), staleTime: 5 * 60_000 });
  const articles = learn.data?.items ?? [];
  const { categories, insuranceEnabled, isLoading: categoriesLoading } = useCategories();
  const insuranceListed = categoriesOf(categories, 'INSURANCE').reduce((n, c) => n + c.productCount, 0);

  return (
    <>
      <Seo title="Compare loans and insurance" description="Discover and compare loans and insurance products with provider-supplied details, then send a single enquiry." canonical="/" />
      <Hero />
      <CategoryGrid loading={categoriesLoading} categories={categories} vertical="LOAN" title="Popular loan categories" sub="Pick a category to see the products currently listed." />

      <section className="bg-surface-blue/50 py-14"><Container>
        <SectionHead title="Featured products" sub="Shown in editorial order. This is not a ranking or a recommendation." action={<Link to="/products" className="u-link text-sm font-semibold text-brand">Browse all</Link>} />
        {featured.isLoading ? <CardSkeletons n={3} /> : featured.isError || !featured.data?.items.length ? <p className="rounded-xl border border-dashed border-line bg-surface p-8 text-center text-sm text-muted">{featured.isError ? 'Products could not be loaded right now.' : 'No products are listed right now.'}</p>
          : <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{featured.data.items.map((p, i) => <Reveal as="li" key={p.slug} index={i}><ProductCard product={p} /></Reveal>)}</ul>}
      </Container></section>

      {insuranceEnabled && <CategoryGrid categories={categories} vertical="INSURANCE" title="Insurance categories" sub="Insurance is listed only where available." />}
      {insuranceEnabled && insuranceListed === 0 && <Container><p className="-mt-6 mb-6 text-sm text-muted">Insurance products are not available right now.</p></Container>}

      <section className="py-14"><Container>
        <div className="grid items-center gap-8 rounded-3xl bg-gradient-to-br from-navy to-brand-deep p-8 text-white md:grid-cols-2 md:p-12">
          <div><GitCompareArrows className="size-8 text-accent" aria-hidden /><h2 className="mt-3 text-3xl font-extrabold !text-white">Compare side by side</h2><p className="mt-3 text-slate-200">Add 2 to 4 products from the same category and see where they differ, and where they are the same. Anything a provider has not supplied is shown as "Not supplied", never as zero.</p><Button asChild variant="accent" className="mt-5"><Link to="/compare">Open compare</Link></Button></div>
          <ul className="grid gap-3 text-sm">{['Differences highlighted row by row', 'Shareable link to your comparison', 'Order is yours, not a ranking'].map((t) => <li key={t} className="rounded-xl bg-white/10 p-4">{t}</li>)}</ul>
        </div>
      </Container></section>

      <section className="py-6"><Container>
        <SectionHead title="Calculators" sub="Illustrative estimates to help you plan." />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[['EMI calculator', '/calculators/emi', 'Monthly instalment and total interest.'], ['Affordability', '/calculators/affordability', 'What EMI fits your income.'], ['Balance transfer', '/calculators/balance-transfer', 'See if moving a loan could help.'], ['Term cover', '/calculators/term-cover', 'A starting point for life cover.']].map(([t, to, b], i) => (
            <Reveal as="li" key={to} index={i}><Link to={to!} className="hover-lift block h-full rounded-2xl border border-line bg-surface p-5"><Calculator className="size-6 text-accent-deep" aria-hidden /><span className="mt-3 block font-bold text-navy">{t}</span><span className="mt-1 block text-sm text-muted">{b}</span></Link></Reveal>
          ))}
        </ul>
      </Container></section>

      <section className="py-14"><Container>
        <SectionHead title="How it works" />
        <ol className="grid gap-5 md:grid-cols-3">
          {[[Search, 'Discover', 'Browse categories or search by product name and narrow by city or amount.'], [GitCompareArrows, 'Compare', 'Put similar products side by side using the details providers have supplied.'], [ClipboardList, 'Enquire', 'Send one enquiry. The provider decides on eligibility and final terms.']].map(([I, t, b], i) => {
            const Icon = I as typeof Search; return (
            <Reveal as="li" key={String(t)} index={i}><Card className="h-full p-6"><span className="flex size-10 items-center justify-center rounded-full bg-brand text-white font-bold">{i + 1}</span><Icon className="mt-4 size-6 text-brand" aria-hidden /><h3 className="mt-2 text-lg font-bold">{String(t)}</h3><p className="mt-1 text-sm text-muted">{String(b)}</p></Card></Reveal>); })}
        </ol>
      </Container></section>

      <section className="bg-surface-green/60 py-14"><Container>
        <SectionHead title="Why use Fincaploan" />
        <ul className="grid gap-5 md:grid-cols-3">
          {[['Provider-supplied details', 'We show figures as supplied by providers, with the source and the date they were last verified.'], ['No hidden ranking', 'Products are listed in editorial order or the order you choose. Nothing is ranked as "best".'], ['Honest gaps', 'If a detail is not supplied we say so instead of guessing.']].map(([t, b], i) => (
            <Reveal as="li" key={t} index={i}><div className="flex gap-3"><ShieldCheck className="mt-1 size-6 shrink-0 text-accent-deep" aria-hidden /><div><h3 className="font-bold">{t}</h3><p className="mt-1 text-sm">{b}</p></div></div></Reveal>
          ))}
        </ul>
      </Container></section>

      {articles.length > 0 && (
        <section className="py-14"><Container>
          <SectionHead title="Learn" sub="Guides from our editorial team." action={<Link to="/learn" className="u-link text-sm font-semibold text-brand">All guides</Link>} />
          <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{articles.map((a, i) => <Reveal as="li" key={a.slug} index={i}><Link to={`/content/${a.slug}`} className="hover-lift block h-full rounded-2xl border border-line bg-surface p-5"><h3 className="font-bold text-navy">{a.title}</h3>{a.excerpt && <p className="mt-2 line-clamp-3 text-sm text-muted">{a.excerpt}</p>}</Link></Reveal>)}</ul>
        </Container></section>
      )}

      {faqs.data && faqs.data.length > 0 && (
        <section className="py-14"><Container className="max-w-3xl">
          <SectionHead title="Frequently asked questions" action={<Link to="/faqs" className="u-link text-sm font-semibold text-brand">All FAQs</Link>} />
          <FaqAccordion items={faqs.data.slice(0, 6).map((f, i) => ({ id: String(i), q: f.question, a: f.answer }))} />
        </Container></section>
      )}

      <Container className="pb-4"><Disclosure>{INDICATIVE_NOTICE} Calculators and comparisons are illustrative and are not an offer or a recommendation.</Disclosure></Container>
    </>
  );
}
