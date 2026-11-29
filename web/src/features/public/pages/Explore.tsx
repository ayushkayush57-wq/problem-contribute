import { ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { EXPLORE_GROUPS, exploreGroup, exploreImg } from '../explore';
import { Seo } from '../components/Seo';
import { BackButton } from '../components/ui';
import { tileTone } from './HomeCategories';
import './home-mock.css';

/** Per-group banner theme: gradient, accent and a secondary link. */
const THEMES: Record<string, { bg: string; accent: string; more: { label: string; to: string } }> =
  {
    'personal-loans': {
      bg: 'linear-gradient(120deg, #060c2b 0%, #0c1c5c 45%, #1f4fc9 100%)',
      accent: '#ffc928',
      more: { label: 'EMI Calculator', to: '/calculators/emi' },
    },
    loans: {
      bg: 'linear-gradient(120deg, #04221f 0%, #0b4a45 45%, #138a7d 100%)',
      accent: '#7ef0c0',
      more: { label: 'Check Eligibility', to: '/check-eligibility' },
    },
    insurance: {
      bg: 'linear-gradient(120deg, #1a0b3d 0%, #3a1d7a 45%, #6a3fd8 100%)',
      accent: '#ffb8d2',
      more: { label: 'Estimate Your Cover', to: '/calculators/health-cover' },
    },
  };

/** Full page for one explore group (/explore/:group): a themed banner, then every item as a card. */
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
            <Link
              key={x.slug}
              to={`/explore/${x.slug}`}
              className="rounded-full bg-[#eef3ff] px-5 py-2.5 font-semibold text-[#1f5bff]"
            >
              {x.title}
            </Link>
          ))}
        </div>
      </div>
    );
  }
  const th = THEMES[g.slug] ?? THEMES['personal-loans']!;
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
            itemListElement: g.items.map((t, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              name: t.label,
              url: t.to,
            })),
          },
        ]}
      />

      {/* banner */}
      <section
        className="relative isolate overflow-hidden text-white"
        style={{ background: th.bg }}
      >
        <span aria-hidden className="ex-grid absolute inset-0 -z-10" />
        <span
          aria-hidden
          className="absolute -right-24 -top-24 -z-10 size-[28rem] rounded-full border border-white/10"
        />
        <span
          aria-hidden
          className="absolute -right-10 -top-10 -z-10 size-[20rem] rounded-full border border-white/10"
        />
        <span
          aria-hidden
          className="absolute -bottom-32 left-1/3 -z-10 size-[26rem] rounded-full opacity-30 blur-3xl"
          style={{ background: th.accent }}
        />
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-end gap-6 px-4 sm:px-6 lg:grid-cols-[1.3fr_0.7fr] lg:px-8">
          <div className="py-7 lg:py-9">
            <div className="flex flex-col items-start gap-3">
              <BackButton fallback="/" className="text-white hover:text-white/80" />
              <nav
                aria-label="Breadcrumb"
                className="flex items-center gap-1 text-sm text-white/70"
              >
                <Link to="/" className="hover:text-white">
                  Home
                </Link>
                <ChevronRight className="size-4" aria-hidden />
                <span aria-current="page" className="font-semibold text-white">
                  {g.title}
                </span>
              </nav>
            </div>
            <h1 className="mt-5 text-3xl font-extrabold leading-tight tracking-tight !text-white sm:text-4xl lg:text-[2.6rem]">
              {g.pageTitle}
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-white/80">{g.intro}</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Link
                to={g.cta.to}
                className="inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-bold text-[#0a1633] shadow-[0_10px_24px_rgb(0_0_0/.25)] transition hover:-translate-y-0.5"
                style={{ background: th.accent }}
              >
                {g.cta.label} <ChevronRight className="size-4" aria-hidden />
              </Link>
              <Link
                to={th.more.to}
                className="inline-flex items-center gap-2 rounded-full border-2 border-white/40 px-5 py-2 text-sm font-bold text-white transition hover:border-white hover:bg-white/10"
              >
                {th.more.label}
              </Link>
            </div>
          </div>

          {/* person standing on the bottom edge of the banner */}
          <div className="relative hidden h-full min-h-[280px] lg:block" aria-hidden>
            <span
              className="absolute bottom-0 left-1/2 size-[300px] -translate-x-1/2 translate-y-1/3 rounded-full opacity-40 blur-2xl"
              style={{ background: th.accent }}
            />
            <img
              src="/explore-img/banner-man.png"
              alt=""
              width={644}
              height={726}
              className="absolute bottom-0 left-1/2 h-[282px] w-auto max-w-none -translate-x-1/2 object-contain drop-shadow-[0_18px_30px_rgb(2_8_30/.35)]"
            />
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-4 lg:grid-cols-6">
          {g.items.map((t, i) => (
            <li key={t.label}>
              <Link to={t.to} className="group block">
                <span
                  className={`hc-tile ${tileTone(i)} block aspect-square overflow-hidden rounded-2xl`}
                >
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
                <h2 className="mt-3 text-base font-bold !text-[#0a1633] group-hover:!text-[#1f5bff]">
                  {t.label}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-[#5a6788]">{t.desc}</p>
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-16 border-t border-[#e3e9f4] pt-8">
          <p className="text-sm font-bold uppercase tracking-wider text-[#5a6788]">Explore more</p>
          <div className="mt-3 flex flex-wrap gap-3">
            {others.map((x) => (
              <Link
                key={x.slug}
                to={`/explore/${x.slug}`}
                className="rounded-full bg-[#eef3ff] px-5 py-2.5 text-sm font-semibold text-[#1f5bff] hover:bg-[#e2eaff]"
              >
                {x.title}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
