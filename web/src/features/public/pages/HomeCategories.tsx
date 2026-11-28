import { ArrowRight, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EXPLORE_GROUPS, exploreImg, type ExploreItem } from '../explore';

/** Soft tile backgrounds, cycled so neighbouring tiles differ (classes in home-mock.css). */
export const tileTone = (i: number) => `hc-c${i % 8}`;

export function ExploreTile({ t, i, eager = false }: { t: ExploreItem; i: number; eager?: boolean }) {
  return (
    <Link to={t.to} className="group block text-center">
      <span className={`hc-tile ${tileTone(i)} block aspect-square overflow-hidden rounded-2xl`}>
          <img
          src={exploreImg(t.img)}
          alt={t.label}
          width={384}
          height={384}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className={`size-full transition duration-300 group-hover:scale-105 ${t.cover ? 'object-cover' : 'object-contain'} ${t.cover ? '' : t.blend ? 'mix-blend-multiply' : 'drop-shadow-[0_8px_12px_rgb(10_22_51/.14)]'}`}
          />
        </span>
      <span className="mt-2 block text-[13px] font-medium leading-snug text-[#1d2a4d] group-hover:text-[#1f5bff] sm:text-sm">
        {t.label}
      </span>
    </Link>
  );
}

/** Three category rows (personal loans, all loans, insurance): up to eight tiles each, "View all" opens the full page. */
export function HomeCategories() {
  return (
    <section className="bg-white py-12 sm:py-16" aria-labelledby="hc-title">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-10 text-center">
          <span className="text-xs font-bold uppercase tracking-[.18em] text-[#1f5bff]">Explore</span>
          <h2 id="hc-title" className="mt-2 text-3xl font-extrabold !text-[#0a1633] sm:text-4xl">
            Loans and Insurance for Every Need
          </h2>
          <p className="mx-auto mt-2 max-w-2xl text-[#4a5675]">
            Compare offers from verified lenders and insurers, check your eligibility and apply online.
          </p>
        </div>
        <div className="space-y-12">
          {EXPLORE_GROUPS.map((g) => (
            <div key={g.slug} aria-labelledby={`hc-${g.slug}`}>
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h3 id={`hc-${g.slug}`} className="text-xl font-extrabold !text-[#0a1633] sm:text-2xl">
                  {g.title}
                </h3>
                <Link
                  to={g.cta.to}
                  className="inline-flex items-center gap-0.5 text-sm font-bold text-[#f26a1b] hover:underline"
                >
                  {g.cta.label} <ChevronRight className="size-4" aria-hidden />
                </Link>
              </div>
              <ul className="hc-strip -mx-4 mt-5 flex snap-x scroll-px-4 gap-4 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-4 sm:gap-4 md:grid-cols-6 lg:grid-cols-8 sm:overflow-visible sm:px-0">
                {g.items.slice(0, 8).map((t, i) => (
                  <li key={t.label} className="w-[30%] shrink-0 snap-start sm:w-auto">
                    <ExploreTile t={t} i={i} />
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex justify-end">
                <Link
                  to={`/explore/${g.slug}`}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1f5bff] hover:underline"
                >
                  {g.viewAll} <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
