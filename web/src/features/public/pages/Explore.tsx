import { ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { EXPLORE_GROUPS, exploreGroup, exploreImg } from '../explore';
import { Seo } from '../components/Seo';
import { tileTone } from './HomeCategories';
import './home-mock.css';

/** Full page for one explore group (/explore/:group): every item as a photo card with a one-line description. */
export default function Explore() {
  const { group } = useParams();
  const g = exploreGroup(group);
  if (!g) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-24 text-center">
        <Seo title="Page not found" robots="noindex, follow" />
        <h1 className="text-3xl font-extrabold">This page doesn’t exist</h1>
        <p className="mt-3 text-[#4a5675]">Pick a category below.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {EXPLORE_GROUPS.map((x) => (
            <Link key={x.slug} to={`/explore/${x.slug}`} className="rounded-full bg-[#eef3ff] px-5 py-2.5 font-semibold text-[#1f5bff]">
              {x.title}
            </Link>
          ))}
        </div>
      </div>
    );
  }
  const others = EXPLORE_GROUPS.filter((x) => x.slug !== g.slug);
  return (
    <div className="bg-white">
      <Seo
        title={g.pageTitle}
        description={g.intro}
        canonical={`/explore/${g.slug}`}
        jsonLd={[
          {
            '@context': 'https://schema.org',
            '@type': 'ItemList',
            name: g.pageTitle,
            itemListElement: g.items.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.label, url: t.to })),
          },
        ]}
      />
      <div className="bg-[#f3f6fb]">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-[#5a6788]">
            <Link to="/" className="hover:text-[#1f5bff]">Home</Link>
            <ChevronRight className="size-4" aria-hidden />
            <span aria-current="page" className="font-semibold text-[#1d2a4d]">{g.title}</span>
          </nav>
          <h1 className="mt-4 text-3xl font-extrabold !text-[#0a1633] sm:text-5xl">{g.pageTitle}</h1>
          <p className="mt-4 max-w-3xl text-lg leading-relaxed text-[#4a5675]">{g.intro}</p>
          <Link
            to={g.cta.to}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#1f5bff] px-7 py-3 font-bold text-white shadow-[0_10px_28px_rgb(31_91_255/.3)] transition hover:bg-[#1a4fe0]"
          >
            {g.cta.label} <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-4 lg:grid-cols-6">
          {g.items.map((t, i) => (
            <li key={t.label}>
              <Link to={t.to} className="group block">
                <span className={`hc-tile ${tileTone(i)} block aspect-square overflow-hidden rounded-2xl`}>
          <img
                    src={exploreImg(t.img)}
                    alt={t.label}
                    width={384}
          height={384}
                    loading={i < 5 ? 'eager' : 'lazy'}
                    decoding="async"
                    className={`size-full transition duration-300 group-hover:scale-105 ${t.cover ? 'object-cover' : 'object-contain'} ${t.cover ? '' : t.blend ? 'mix-blend-multiply' : 'drop-shadow-[0_8px_12px_rgb(10_22_51/.14)]'}`}
          />
        </span>
                <h2 className="mt-3 text-base font-bold !text-[#0a1633] group-hover:!text-[#1f5bff]">{t.label}</h2>
                <p className="mt-1 text-sm leading-relaxed text-[#5a6788]">{t.desc}</p>
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-16 border-t border-[#e3e9f4] pt-8">
          <p className="text-sm font-bold uppercase tracking-wider text-[#5a6788]">Explore more</p>
          <div className="mt-3 flex flex-wrap gap-3">
            {others.map((x) => (
              <Link key={x.slug} to={`/explore/${x.slug}`} className="rounded-full bg-[#eef3ff] px-5 py-2.5 text-sm font-semibold text-[#1f5bff] hover:bg-[#e2eaff]">
                {x.title}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
