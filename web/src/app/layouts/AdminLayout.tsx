import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Forbidden } from '@/lib/auth/guards';
import { ADMIN_NAV, locate } from './adminNav';
import { countFor, useToday } from '@/lib/admin/today';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ThemeToggle';
import { ErrorBoundary } from '@/components/feedback/feedback';
import { cn } from '@/lib/utils';
import symbol from '@/assets/logos/fincaploan-symbol.png';
import wordmark from '@/assets/logos/fincaploan-wordmark.png';

export function AdminLayout() {
  const { staff, can, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const nav = useNavigate();
  const { pathname } = useLocation();
  // UX gate: a page whose nav entry needs a permission the user lacks shows Forbidden instead of firing requests that would 403.
  const gate = ADMIN_NAV.flatMap((g) => g.items)
    .filter(
      (i) =>
        i.perm && (pathname === i.to || (i.to !== '/admin' && pathname.startsWith(`${i.to}/`))),
    )
    .sort((a, b) => b.to.length - a.to.length)[0];
  const blocked = !!gate?.perm && !can(gate.perm);
  const env = import.meta.env.VITE_ENV_LABEL;
  const today = useToday();
  const here = locate(pathname);
  const groups = ADMIN_NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.perm || can(i.perm)),
  })).filter((g) => g.items.length);
  return (
    <div className="min-h-screen bg-surface-alt">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-lg focus:bg-surface focus:p-3"
      >
        Skip to content
      </a>
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-line bg-surface shadow-pop transition-transform duration-300 lg:translate-x-0 lg:shadow-none',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
        aria-label="Admin navigation"
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-5">
          <Link to="/admin" className="flex items-center gap-2 rounded-lg">
            <img src={symbol} alt="" className="h-8" />
            <img src={wordmark} alt="Fincaploan admin" className="h-6" />
          </Link>
          <button
            className="grid size-11 place-items-center rounded-lg text-muted hover:bg-surface-blue lg:hidden"
            onClick={() => setOpen(false)}
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          {groups.map((g) => {
            const hasActive = g.items.some((i) =>
              i.to === '/admin'
                ? pathname === i.to
                : pathname === i.to || pathname.startsWith(`${i.to}/`),
            );
            // Collapsed by default, open for the section you are in: fourteen open sections made the rail a wall.
            const isClosed = (closed[g.title] ?? true) && !hasActive;
            const panelId = `nav-${g.title.replace(/\W+/g, '-').toLowerCase()}`;
            return (
              <div key={g.title} className="mb-3">
                <button
                  type="button"
                  aria-expanded={!isClosed}
                  aria-controls={panelId}
                  onClick={() => setClosed((c) => ({ ...c, [g.title]: !isClosed }))}
                  className="group flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-[11px] font-bold uppercase tracking-wider text-muted transition-colors hover:text-navy"
                >
                  <span className="grid size-6 place-items-center rounded-md bg-surface-blue text-brand">
                    <g.icon className="size-3.5" aria-hidden />
                  </span>
                  <span className="flex-1 text-left">{g.title}</span>
                  {(() => {
                    const n = g.items.reduce((a, i) => a + countFor(today.data, i.counter), 0);
                    return n > 0 ? (
                      <span
                        className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                        aria-label={`${n} waiting in ${g.title}`}
                      >
                        {n > 99 ? '99+' : n}
                      </span>
                    ) : null;
                  })()}
                  <ChevronDown
                    className={cn('size-3.5 transition-transform', isClosed && '-rotate-90')}
                    aria-hidden
                  />
                </button>
                <div
                  id={panelId}
                  hidden={isClosed}
                  className="ml-5 mt-1 space-y-0.5 border-l border-line pl-2"
                >
                  {g.items.map((i) => (
                    <NavLink
                      key={i.to}
                      to={i.to}
                      end={i.to === '/admin'}
                      onClick={() => setOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'relative block rounded-lg px-3 py-2 text-sm font-medium text-ink transition-colors hover:bg-surface-blue',
                          isActive &&
                            'bg-surface-blue font-semibold text-brand-deep before:absolute before:-left-[9px] before:top-1.5 before:h-6 before:w-0.5 before:rounded-full before:bg-brand dark:text-ink',
                        )
                      }
                    >
                      <span className="flex items-center justify-between gap-2">
                        {i.label}
                        {countFor(today.data, i.counter) > 0 && (
                          <span
                            className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                            aria-label={`${countFor(today.data, i.counter)} waiting`}
                          >
                            {countFor(today.data, i.counter)}
                          </span>
                        )}
                      </span>
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-navy/50 backdrop-blur-sm lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      )}
      <div className="lg:pl-72">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-line bg-surface/85 px-4 backdrop-blur-md sm:px-6">
          <button
            className="grid size-11 place-items-center rounded-lg text-ink hover:bg-surface-blue lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="size-6" />
          </button>
          <div className="hidden lg:block">
            {env && env !== 'production' && (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold uppercase text-warning">
                {env}
              </span>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-3 text-sm">
            <span
              className="hidden size-9 shrink-0 place-items-center rounded-full bg-grad-brand text-xs font-bold text-white sm:grid"
              aria-hidden
            >
              {(staff?.fullName ?? '?')
                .split(/\s+/)
                .map((w) => w[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </span>
            <div className="min-w-0 text-right leading-tight sm:text-left">
              <div className="truncate font-semibold text-navy">{staff?.fullName}</div>
              <div className="hidden truncate text-xs text-muted sm:block">
                {staff?.roles.join(', ')}
              </div>
            </div>
            <ThemeToggle />
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await logout();
                nav('/admin/login');
              }}
            >
              <LogOut className="size-4" />
              Sign out
            </Button>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-[1400px] p-4 sm:p-6 lg:p-8">
          {here && here.group.items.length > 1 && (
            <nav aria-label="Section pages" className="mb-5 -mx-1 overflow-x-auto">
              <ul className="flex min-w-max gap-1 px-1">
                {here.group.items
                  .filter((i) => !i.perm || can(i.perm))
                  .map((i) => {
                    const n = countFor(today.data, i.counter);
                    const active = i.to === here.item.to;
                    return (
                      <li key={i.to}>
                        <Link
                          to={i.to}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors',
                            active ? 'bg-brand text-white' : 'text-ink hover:bg-surface-blue',
                          )}
                        >
                          {i.label}
                          {n > 0 && (
                            <span
                              className={cn(
                                'rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none',
                                active ? 'bg-white text-brand-deep' : 'bg-danger text-white',
                              )}
                            >
                              {n}
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
              </ul>
            </nav>
          )}
          <ErrorBoundary>{blocked ? <Forbidden /> : <Outlet />}</ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
