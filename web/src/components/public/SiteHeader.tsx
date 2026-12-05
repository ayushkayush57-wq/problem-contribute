import { ChevronDown, Menu, Search, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import symbol from '@/assets/logos/fincaploan-symbol.png';
import wordmark from '@/assets/logos/fincaploan-wordmark.png';
import { Modal } from '@/components/ui/dialog';
import { useAuth } from '@/lib/auth/AuthProvider';
import { HeaderSearch } from './HeaderSearch';
import { useCategories } from '@/features/public/categories';
import { buildNav } from './nav';
import { useI18n } from '@/lib/i18n/I18nProvider';
import './header-dark.css';

export function Logo({ className = 'h-9' }: { className?: string }) {
  return (
    <Link
      to="/"
      className={`flex shrink-0 items-center gap-3 ${className}`}
      aria-label="Fincaploan home"
    >
      <img src={symbol} alt="" className="h-full w-auto" />
      <img src={wordmark} alt="Fincaploan" className="hidden h-[58%] w-auto sm:block" />
    </Link>
  );
}

function AccountButton({ onClick }: { onClick?: () => void }) {
  const { principal } = useAuth();
  const customer = principal?.type === 'CUSTOMER';
  const { t } = useI18n();
  return (
    <Link
      to={customer ? '/account' : '/login'}
      onClick={onClick}
      className="glow-btn inline-flex h-11 items-center gap-2 rounded-full bg-gradient-to-r from-brand to-violet px-5 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:brightness-110 active:scale-[0.97]"
    >
      <User className="size-4" aria-hidden />
      {customer ? t('header.account') : t('header.login')}
    </Link>
  );
}

/** Icon tile colours for mega-menu links, cycled per item (after the reference). */
const NAV_TONES = [
  'linear-gradient(135deg,#3b82f6,#1d4ed8)',
  'linear-gradient(135deg,#ec4899,#be185d)',
  'linear-gradient(135deg,#22d3ee,#0891b2)',
  'linear-gradient(135deg,#f87171,#dc2626)',
  'linear-gradient(135deg,#34d399,#059669)',
  'linear-gradient(135deg,#fbbf24,#d97706)',
  'linear-gradient(135deg,#a78bfa,#7c3aed)',
  'linear-gradient(135deg,#fb923c,#ea580c)',
];

/** Menus with few links get a narrower, single-column panel so the dropdown has no empty area. */
const panelWidth = (n: number) =>
  n <= 4
    ? 'max-w-[760px] lg:grid-cols-[1fr_280px]'
    : n <= 8
      ? 'max-w-5xl lg:grid-cols-[1fr_280px]'
      : 'max-w-6xl lg:grid-cols-[1fr_300px]';
/** Few rows of links: the feature card shrinks (shorter image, clamped text) to match the list height. */
const shortMenu = (n: number) => Math.ceil(n / (n > 4 ? 2 : 1)) <= 3;

export function SiteHeader() {
  const loc = useLocation();
  const { categories, insuranceEnabled } = useCategories();
  const { t } = useI18n();
  const NAV = useMemo(
    () => buildNav(categories, insuranceEnabled, t),
    [categories, insuranceEnabled, t],
  );
  const [open, setOpen] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [seenKey, setSeenKey] = useState(loc.key);
  if (seenKey !== loc.key) {
    setSeenKey(loc.key);
    setOpen(null);
    setDrawer(false);
  }
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  const enter = (id: string) => {
    clearTimeout(timer.current);
    setOpen(id);
  };
  const leave = () => {
    timer.current = setTimeout(() => setOpen(null), 150);
  };

  return (
    <header
      ref={bar}
      className={`glass sticky top-0 z-40 border-x-0 border-t-0 shadow-[0_1px_0_rgb(10_22_51/.03),0_8px_24px_rgb(10_22_51/.04)] hm-nav`}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2"
      >
        {t('skip.content')}
      </a>
      <div className="mx-auto flex h-[68px] max-w-7xl items-center gap-4 px-4 sm:px-6 lg:px-8">
        <Logo className="h-12" />
        <nav aria-label="Primary" className="ml-4 hidden items-center gap-1 lg:flex">
          {NAV.map((m) => (
            <div
              key={m.id}
              onMouseEnter={() => enter(m.id)}
              onMouseLeave={leave}
              onFocus={() => enter(m.id)}
            >
              <button
                type="button"
                aria-expanded={open === m.id}
                aria-controls={`mega-${m.id}`}
                onClick={() => setOpen(open === m.id ? null : m.id)}
                className="flex h-11 items-center gap-1 rounded-full px-2.5 text-sm font-semibold xl:px-3.5 text-ink transition hover:bg-surface-blue hover:text-brand aria-expanded:bg-surface-blue aria-expanded:text-brand"
              >
                {m.label}
                <ChevronDown
                  className={`size-3.5 transition-transform ${open === m.id ? 'rotate-180' : ''}`}
                  aria-hidden
                />
              </button>
              {open === m.id && (
                <div
                  id={`mega-${m.id}`}
                  className="pointer-events-none absolute inset-x-0 top-[68px] px-4 pt-2 sm:px-6 lg:px-8"
                  onMouseEnter={() => enter(m.id)}
                  onMouseLeave={leave}
                >
                  <div
                    className={`pub-enter nv-panel pointer-events-auto mx-auto grid grid-cols-1 gap-6 rounded-3xl border border-line bg-surface p-6 shadow-pop lg:p-7 ${panelWidth(m.links.length)}`}
                  >
                    <ul
                      className={`grid grid-cols-1 content-start gap-1 ${m.links.length > 4 ? 'sm:grid-cols-2' : ''}`}
                    >
                      {m.links.map((l, li) => (
                        <li key={l.to + l.label}>
                          <Link
                            to={l.to}
                            className="group flex gap-3.5 rounded-2xl p-3 transition hover:bg-surface-blue"
                          >
                            {l.icon && (
                              <span
                                className="nv-ico grid size-11 shrink-0 place-items-center rounded-xl text-white shadow-[0_6px_14px_rgb(10_22_51/.18)] transition group-hover:scale-105"
                                style={{ ['--ico' as string]: NAV_TONES[li % NAV_TONES.length] }}
                                aria-hidden="true"
                              >
                                <l.icon className="size-5" aria-hidden />
                              </span>
                            )}
                            <span className="min-w-0 pt-0.5">
                              <span className="block text-[15px] font-bold text-ink">
                                {l.label}
                              </span>
                              {l.blurb && (
                                <span className="mt-0.5 block text-[13px] leading-snug text-muted">
                                  {l.blurb}
                                </span>
                              )}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {m.feature && (
                      <div className="hidden lg:block">
                        <img
                          src={m.feature.img}
                          alt=""
                          width={600}
                          height={400}
                          loading="lazy"
                          className={`w-full rounded-2xl object-cover ${shortMenu(m.links.length) ? 'aspect-[2.4]' : 'aspect-[1.7]'}`}
                        />
                        <p className="mt-4 font-display text-lg font-bold text-ink">
                          {m.feature.title}
                        </p>
                        <p
                          className={`mt-1 text-[13px] leading-relaxed text-muted ${shortMenu(m.links.length) ? 'line-clamp-2' : ''}`}
                        >
                          {m.feature.text}
                        </p>
                        <Link
                          to={m.to}
                          className="mt-4 inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-brand px-5 text-sm font-semibold text-white transition hover:brightness-110"
                        >
                          {t('nav.view', { name: m.label })}
                        </Link>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </nav>
        <div className="ml-auto hidden w-56 shrink-0 xl:block 2xl:w-64">
          <HeaderSearch />
        </div>
        {/* Between md and xl the full search box does not fit beside the menu; a search link stands in for it. */}
        <Link
          to="/search"
          aria-label="Search products"
          className="ml-auto hidden size-11 shrink-0 items-center justify-center rounded-full border border-line text-ink transition hover:bg-surface-blue md:inline-flex xl:hidden"
        >
          <Search className="size-5" aria-hidden />
        </Link>
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <div className="hidden sm:block">
            <AccountButton />
          </div>
          <button
            type="button"
            className="inline-flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink transition hover:bg-surface-blue lg:hidden"
            aria-label={t('header.openMenu')}
            onClick={() => setDrawer(true)}
          >
            <Menu className="size-5" />
          </button>
        </div>
      </div>
      <Modal
        open={drawer}
        onOpenChange={setDrawer}
        title={t('header.menu')}
        side
        className={`max-w-sm hm-drawer`}
      >
        <div className="space-y-5">
          <HeaderSearch onDone={() => setDrawer(false)} />
          <AccountButton onClick={() => setDrawer(false)} />
          {NAV.map((m) => (
            <section key={m.id} aria-label={m.label}>
              <h3 className="eyebrow mb-1 px-3">{m.label}</h3>
              <ul>
                {m.links.map((l) => (
                  <li key={l.to + l.label}>
                    <NavLink
                      to={l.to}
                      onClick={() => setDrawer(false)}
                      className="block min-h-11 rounded-xl px-3 py-2.5 text-sm font-medium text-ink hover:bg-surface-blue"
                    >
                      {l.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Modal>
    </header>
  );
}
