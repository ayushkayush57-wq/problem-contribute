import { ChevronDown, Menu, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import symbol from '@/assets/logos/fincaploan-symbol.png';
import wordmark from '@/assets/logos/fincaploan-wordmark.png';
import { Modal } from '@/components/ui/dialog';
import { useAuth } from '@/lib/auth/AuthProvider';
import { HeaderSearch } from './HeaderSearch';
import { useCategories } from '@/features/public/categories';
import { buildNav } from './nav';
import { LanguageSwitcher } from './LanguageSwitcher';
import { useI18n } from '@/lib/i18n/I18nProvider';

export function Logo({ className = 'h-9' }: { className?: string }) {
  return (
    <Link to="/" className={`flex items-center gap-2 ${className}`} aria-label="Fincaploan home">
      <img src={symbol} alt="" className="h-full w-auto" /><img src={wordmark} alt="Fincaploan" className="hidden h-[62%] w-auto sm:block" />
    </Link>
  );
}

function AccountButton({ onClick }: { onClick?: () => void }) {
  const { principal } = useAuth();
  const customer = principal?.type === 'CUSTOMER';
  const { t } = useI18n();
  return (
    <Link to={customer ? '/account' : '/login'} onClick={onClick} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-brand to-brand-deep px-4 text-sm font-semibold text-white shadow-card transition hover:brightness-110">
      <User className="size-4" aria-hidden />{customer ? t('header.account') : t('header.login')}
    </Link>
  );
}

export function SiteHeader() {
  const loc = useLocation();
  const { categories, insuranceEnabled } = useCategories();
  const { t } = useI18n();
  const NAV = useMemo(() => buildNav(categories, insuranceEnabled, t), [categories, insuranceEnabled, t]);
  const [open, setOpen] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [seenKey, setSeenKey] = useState(loc.key);
  if (seenKey !== loc.key) { setSeenKey(loc.key); setOpen(null); setDrawer(false); }
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!bar.current?.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, []);
  const enter = (id: string) => { clearTimeout(timer.current); setOpen(id); };
  const leave = () => { timer.current = setTimeout(() => setOpen(null), 150); };

  return (
    <header ref={bar} className="sticky top-0 z-40 border-b border-line bg-surface/90 backdrop-blur-md">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2">{t('skip.content')}</a>
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6 lg:px-8">
        <Logo />
        <nav aria-label="Primary" className="ml-4 hidden items-center gap-1 lg:flex">
          {NAV.map((m) => (
            <div key={m.id} onMouseEnter={() => enter(m.id)} onMouseLeave={leave} onFocus={() => enter(m.id)}>
              <button type="button" aria-expanded={open === m.id} aria-controls={`mega-${m.id}`} onClick={() => setOpen(open === m.id ? null : m.id)}
                className="flex h-10 items-center gap-1 rounded-lg px-3 text-sm font-semibold text-navy hover:bg-surface-blue">
                {m.label}<ChevronDown className={`size-3.5 transition-transform ${open === m.id ? 'rotate-180' : ''}`} aria-hidden />
              </button>
              {open === m.id && (
                <div id={`mega-${m.id}`} className="pub-enter absolute left-0 right-0 top-16 border-b border-line bg-surface shadow-pop" onMouseEnter={() => enter(m.id)} onMouseLeave={leave}>
                  <div className="mx-auto grid grid-cols-1 max-w-7xl gap-8 px-8 py-6 lg:grid-cols-[240px_1fr]">
                    <div><p className="font-display text-lg font-bold text-navy">{m.label}</p><p className="mt-1 text-sm text-muted">{m.intro}</p><Link to={m.to} className="u-link mt-3 inline-block text-sm font-semibold text-brand">{t('nav.view', { name: m.label })}</Link></div>
                    <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3">
                      {m.links.map((l) => (
                        <li key={l.to + l.label}><Link to={l.to} className="flex gap-3 rounded-xl p-3 transition hover:bg-surface-blue">
                          {l.icon && <l.icon className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />}
                          <span><span className="block text-sm font-semibold text-navy">{l.label}</span>{l.blurb && <span className="block text-xs text-muted">{l.blurb}</span>}</span></Link></li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          ))}
        </nav>
        <div className="ml-auto hidden w-64 md:block xl:w-80"><HeaderSearch /></div>
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <div className="hidden sm:block"><LanguageSwitcher /></div>
          <div className="hidden sm:block"><AccountButton /></div>
          <button type="button" className="inline-flex size-10 items-center justify-center rounded-xl border border-line lg:hidden" aria-label={t('header.openMenu')} onClick={() => setDrawer(true)}><Menu className="size-5" /></button>
        </div>
      </div>
      <Modal open={drawer} onOpenChange={setDrawer} title={t('header.menu')} side className="max-w-sm">
        <div className="space-y-5">
          <HeaderSearch onDone={() => setDrawer(false)} />
          <LanguageSwitcher />
          <AccountButton onClick={() => setDrawer(false)} />
          {NAV.map((m) => (
            <section key={m.id} aria-label={m.label}>
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">{m.label}</h3>
              <ul>{m.links.map((l) => <li key={l.to + l.label}><NavLink to={l.to} onClick={() => setDrawer(false)} className="block rounded-lg px-2 py-2 text-sm font-medium text-navy hover:bg-surface-blue">{l.label}</NavLink></li>)}</ul>
            </section>
          ))}
        </div>
      </Modal>
    </header>
  );
}
