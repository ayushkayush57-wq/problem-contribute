import { Suspense, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BadgeCheck,
  Banknote,
  Bell,
  Link2,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Megaphone,
  Menu,
  PenSquare,
  Percent,
  ShieldCheck,
  Users,
  X,
  CheckCircle2,
  Info,
  AlertTriangle,
} from 'lucide-react';
import logo from '@/assets/logos/fincaploan-logo-full.png';
import { useAuth } from '@/lib/auth/AuthProvider';
import { ErrorBoundary, PageSpinner } from '@/components/feedback/feedback';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { fetchMe, qk } from './api';
import { STATUS_INFO } from './logic';

const NAV = [
  { to: '/portal/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/portal/campaigns', label: 'Campaigns', icon: Megaphone },
  { to: '/portal/links', label: 'Tracking links', icon: Link2 },
  { to: '/portal/content', label: 'Content', icon: PenSquare },
  { to: '/portal/leads', label: 'Leads report', icon: Users },
  { to: '/portal/insights', label: 'Daily report & creatives', icon: LayoutDashboard },
  { to: '/portal/postback', label: 'Postback', icon: Link2 },
  { to: '/portal/commissions', label: 'Commissions', icon: Percent },
  { to: '/portal/payouts', label: 'Balance & payouts', icon: Banknote },
  { to: '/portal/disputes', label: 'Disputes', icon: Percent },
  { to: '/portal/verification', label: 'Verification', icon: BadgeCheck },
  { to: '/portal/notifications', label: 'Notifications', icon: Bell },
  { to: '/portal/security', label: 'Security', icon: ShieldCheck },
  { to: '/portal/support', label: 'Support', icon: LifeBuoy },
];

function Nav({ onNavigate, dark }: { onNavigate?: () => void; dark?: boolean }) {
  return (
    <nav aria-label="Portal" className="flex flex-col gap-1">
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 min-h-11 rounded-xl px-3 py-2.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
              isActive
                ? 'bg-grad-brand text-white shadow-[0_6px_18px_rgb(34_80_244/.35)]'
                : dark
                  ? 'text-white/80 hover:bg-white/10 hover:text-white'
                  : 'text-ink hover:bg-surface-blue',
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

function StatusBanner() {
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  if (!me.data) return null;
  const info = STATUS_INFO[me.data.status];
  const Icon =
    info.tone === 'success' ? CheckCircle2 : info.tone === 'danger' ? AlertTriangle : Info;
  return (
    <div
      role="status"
      className={cn(
        'mb-6 flex flex-wrap items-start gap-3 rounded-[var(--radius-card)] border p-4 text-sm shadow-card',
        info.tone === 'success'
          ? 'border-accent/30 bg-surface-green'
          : info.tone === 'danger'
            ? 'border-danger/30 bg-red-50 dark:bg-red-950/30'
            : 'border-line bg-surface',
      )}
    >
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-navy">Account status: {info.title}</p>
        <p className="mt-0.5 text-ink">{info.body}</p>
      </div>
      <Badge tone={me.data.canGenerateLinks ? 'success' : 'warning'}>
        {me.data.canGenerateLinks ? 'Link generation: on' : 'Link generation: off'}
      </Badge>
    </div>
  );
}

export function PortalLayout() {
  const { logout, principal } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const out = async () => {
    try {
      await logout();
    } finally {
      nav('/portal/login', { replace: true });
    }
  };
  return (
    <div className="min-h-screen bg-surface-alt">
      <a
        href="#portal-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface/90 px-4 backdrop-blur lg:hidden">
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
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col gap-4 overflow-y-auto border-r border-white/10 bg-[#0a1633] bg-[radial-gradient(80%_40%_at_0%_0%,rgb(109_94_252/.28),transparent_70%)] p-4 lg:flex">
        <img
          src={logo}
          alt="Fincaploan"
          className="h-10 w-auto self-start rounded-xl bg-white px-3 py-1.5"
        />
        <p className="px-1 text-xs font-semibold uppercase tracking-[0.14em] text-white/60">
          Partner portal
        </p>
        <Nav dark />
        <div className="mt-auto space-y-2 border-t border-white/10 pt-3">
          {me.data && (
            <div className="px-1 text-xs text-white/70">
              <p className="truncate font-semibold text-white">{me.data.displayName}</p>
              <p>
                {me.data.publicId} · {me.data.type === 'AFFILIATE' ? 'Affiliate' : 'Influencer'}
              </p>
            </div>
          )}
          <Button
            variant="outline"
            size="sm"
            className="w-full border-white/25 bg-white/10 text-white hover:bg-white/20"
            onClick={out}
          >
            <LogOut className="size-4" />
            Sign out
          </Button>
        </div>
      </aside>
      <main
        id="portal-main"
        className="px-4 py-6 lg:ml-64 lg:px-8"
        data-principal={principal?.type}
      >
        <div className="mx-auto max-w-6xl">
          <StatusBanner />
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
export default PortalLayout;
