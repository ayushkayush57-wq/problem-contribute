import { Suspense, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Boxes,
  FileSpreadsheet,
  Gauge,
  Inbox,
  KeyRound,
  LogOut,
  Menu,
  MessageSquareReply,
  Receipt,
  Timer,
  Upload,
  Users,
  X,
} from 'lucide-react';
import logo from '@/assets/logos/fincaploan-logo-full.png';
import { useAuth } from '@/lib/auth/AuthProvider';
import { ErrorBoundary, PageSpinner } from '@/components/feedback/feedback';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { fetchMe, qk } from './api';

const NAV = [
  { to: '/partner/dashboard', label: 'Dashboard', icon: Gauge },
  { to: '/partner/leads', label: 'Lead inbox', icon: Inbox },
  { to: '/partner/sla', label: 'SLA', icon: Timer },
  { to: '/partner/products', label: 'Products & rates', icon: Boxes },
  { to: '/partner/feeds', label: 'Rate feeds', icon: Upload },
  { to: '/partner/integration', label: 'API keys & webhooks', icon: KeyRound },
  { to: '/partner/invoices', label: 'Invoices', icon: Receipt },
  { to: '/partner/statements', label: 'Statements', icon: FileSpreadsheet },
  { to: '/partner/team', label: 'Team', icon: Users },
  { to: '/partner/reviews', label: 'Reviews & questions', icon: MessageSquareReply },
];

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Partner portal" className="flex flex-col gap-1">
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all',
              isActive
                ? 'bg-grad-brand font-semibold text-white shadow-[var(--shadow-glow)]'
                : 'text-ink hover:bg-surface-blue hover:text-navy',
            )
          }
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export default function PartnerLayout() {
  const { logout } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const out = async () => {
    try {
      await logout();
    } finally {
      nav('/partner/login', { replace: true });
    }
  };
  return (
    <div className="min-h-screen bg-surface-alt">
      <a
        href="#partner-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface/90 px-4 backdrop-blur-md lg:hidden">
        <img src={logo} alt="Fincaploan" className="h-8 w-auto" />
        <Button
          variant="ghost"
          size="icon"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </Button>
      </header>
      {open && (
        <div className="fixed inset-x-0 top-14 z-20 max-h-[calc(100vh-3.5rem)] overflow-y-auto border-b border-line bg-surface p-4 shadow-pop lg:hidden">
          <Nav onNavigate={() => setOpen(false)} />
          <Button variant="outline" className="mt-3 w-full" onClick={out}>
            <LogOut className="size-4" />
            Sign out
          </Button>
        </div>
      )}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col gap-4 overflow-y-auto border-r border-line bg-surface p-5 lg:flex">
        <img src={logo} alt="Fincaploan" className="h-10 w-auto self-start" />
        <p className="eyebrow !text-muted rounded-lg bg-surface-blue px-3 py-1.5 !text-[11px]">
          Lender &amp; insurer portal
        </p>
        <Nav />
        <div className="mt-auto space-y-2 border-t border-line pt-3">
          {me.data && (
            <div className="rounded-xl bg-surface-alt px-3 py-2 text-xs text-muted">
              <p className="truncate font-semibold text-navy">{me.data.partner.name}</p>
              <p>
                {me.data.fullName} · {me.data.role.toLowerCase()}
              </p>
            </div>
          )}
          <Button variant="outline" size="sm" className="w-full" onClick={out}>
            <LogOut className="size-4" />
            Sign out
          </Button>
        </div>
      </aside>
      <main id="partner-main" className="px-4 py-6 lg:ml-64 lg:px-10 lg:py-8">
        <div className="mx-auto max-w-6xl">
          <ErrorBoundary>
            <Suspense fallback={<PageSpinner />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>
    </div>
  );
}
