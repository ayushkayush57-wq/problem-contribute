import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Forbidden } from '@/lib/auth/guards';
import { ADMIN_NAV } from './adminNav';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/feedback/feedback';
import { cn } from '@/lib/utils';
import symbol from '@/assets/logos/fincaploan-symbol.png';
import wordmark from '@/assets/logos/fincaploan-wordmark.png';

export function AdminLayout() {
  const { staff, can, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const { pathname } = useLocation();
  // UX gate: a page whose nav entry needs a permission the user lacks shows Forbidden instead of firing requests that would 403.
  const gate = ADMIN_NAV.flatMap((g) => g.items).filter((i) => i.perm && (pathname === i.to || (i.to !== '/admin' && pathname.startsWith(`${i.to}/`)))).sort((a, b) => b.to.length - a.to.length)[0];
  const blocked = !!gate?.perm && !can(gate.perm);
  const env = import.meta.env.VITE_ENV_LABEL;
  const groups = ADMIN_NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.perm || can(i.perm)) })).filter((g) => g.items.length);
  return (
    <div className="min-h-screen bg-surface-blue/40">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-lg focus:bg-surface focus:p-3">Skip to content</a>
      <aside className={cn('fixed inset-y-0 left-0 z-40 w-72 overflow-y-auto border-r border-line bg-surface p-4 transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')} aria-label="Admin navigation">
        <div className="mb-5 flex items-center justify-between">
          <Link to="/admin" className="flex items-center gap-2"><img src={symbol} alt="" className="h-8" /><img src={wordmark} alt="Fincaploan admin" className="h-6" /></Link>
          <button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
        </div>
        {groups.map((g) => (
          <div key={g.title} className="mb-4">
            <p className="mb-1 flex items-center gap-2 px-2 text-[11px] font-bold uppercase tracking-wider text-muted"><g.icon className="size-3.5" aria-hidden />{g.title}</p>
            {g.items.map((i) => (
              <NavLink key={i.to} to={i.to} end={i.to === '/admin'} onClick={() => setOpen(false)} className={({ isActive }) => cn('block rounded-lg px-3 py-2 text-sm font-medium text-ink hover:bg-surface-blue', isActive && 'bg-surface-blue text-brand-deep font-semibold')}>{i.label}</NavLink>
            ))}
          </div>))}
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-navy/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <div className="lg:pl-72">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-surface/95 px-4 backdrop-blur">
          <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-6" /></button>
          <div className="hidden lg:block">{env && env !== 'production' && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold uppercase text-warning">{env}</span>}</div>
          <div className="flex items-center gap-3 text-sm">
            <div className="text-right leading-tight"><div className="font-semibold text-navy">{staff?.fullName}</div><div className="text-xs text-muted">{staff?.roles.join(', ')}</div></div>
            <Button variant="outline" size="sm" onClick={async () => { await logout(); nav('/admin/login'); }}><LogOut className="size-4" />Sign out</Button>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-[1400px] p-4 sm:p-6"><ErrorBoundary>{blocked ? <Forbidden /> : <Outlet />}</ErrorBoundary></main>
      </div>
    </div>
  );
}
